/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95 data access for staff credentials and sessions. Works with node-postgres (Pool/Client)
// and PGlite (tests), which both expose query(text, values) -> { rows }.
import type { StaffRole } from "./types.js";

export type Queryable = { query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: T[] }> };

export type StaffCredentials = {
  id: string;
  subject: string;
  email: string;
  passwordHash: string | null;
  role: StaffRole;
  active: boolean;
};

export type StaffSession = {
  sessionId: string;
  userId: string;
  subject: string;
  email: string;
  fullName: string;
  role: StaffRole;
  mustChangePassword: boolean;
  isProtectedAdmin: boolean;
  passwordHash: string | null;
  expiresAt: Date;
  lastSeenAt: Date;
};

export class DuplicateStaffEmailError extends Error {}

/** How a database function's result is returned, mirroring what supabase-js rpc() returned. */
export type FunctionResult = "rows" | "value" | "void";
export type Transaction = <T>(work: (db: Queryable) => Promise<T>) => Promise<T>;

export type AuthStore = {
  findCredentials(email: string): Promise<StaffCredentials | null>;
  createSession(input: { userId: string; tokenHash: string; expiresAt: Date; userAgent?: string }): Promise<void>;
  findSession(tokenHash: string, idleTimeoutMs: number): Promise<StaffSession | null>;
  touchSession(sessionId: string): Promise<void>;
  revokeSession(tokenHash: string): Promise<void>;
  replacePasswordHash(userId: string, expectedHash: string, newHash: string): Promise<boolean>;
  recordSignIn(userId: string): Promise<void>;
  completePasswordChange(userId: string, expectedHash: string, newHash: string): Promise<boolean>;
  canManageStaff(subject: string): Promise<boolean>;
  createStaff(actorSubject: string, input: { email: string; fullName: string; role: StaffRole; passwordHash: string }): Promise<string>;
  resetStaffPassword(actorSubject: string, staffId: string, passwordHash: string): Promise<boolean>;
  deactivateStaff(actorSubject: string, staffId: string): Promise<boolean>;
  rateLimitHit(key: string, windowMs: number): Promise<{ hits: number; resetAt: Date }>;
  rateLimitDecrement(key: string): Promise<void>;
  rateLimitReset(key: string): Promise<void>;
  purgeExpired(): Promise<void>;
  /**
   * Runs one public.* database function as the signed-in staff member: inside a transaction
   * with role authenticated and request.jwt.claims {sub, session_id}, so auth.uid(), the
   * function's own role checks and RLS still apply (second layer behind the Express checks).
   */
  callAsStaff(session: StaffSession, name: string, args: Record<string, unknown>, result: FunctionResult): Promise<unknown>;
};

const FUNCTION_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

const roles = new Set(["admin", "registrar", "teacher", "academic_coordinator"]);
const asDate = (value: unknown) => value instanceof Date ? value : new Date(String(value));

export function createPgAuthStore(db: Queryable, transaction?: Transaction): AuthStore {
  return {
    async findCredentials(email) {
      const { rows } = await db.query<{ id: string; auth_user_id: string; email: string; password_hash: string | null; role: string; account_status: string }>(
        "select id::text, auth_user_id::text, email, password_hash, role, account_status from public.users where lower(email) = lower($1) limit 1",
        [email]);
      const row = rows[0];
      if (!row || !roles.has(row.role)) return null;
      return { id: row.id, subject: row.auth_user_id, email: row.email, passwordHash: row.password_hash,
        role: row.role as StaffRole, active: row.account_status === "active" };
    },
    async createSession({ userId, tokenHash, expiresAt, userAgent }) {
      await db.query("insert into public.sessions (user_id, token_hash, expires_at, user_agent) values ($1::bigint, $2, $3, $4)",
        [userId, tokenHash, expiresAt.toISOString(), userAgent ? userAgent.slice(0, 256) : null]);
    },
    async findSession(tokenHash, idleTimeoutMs) {
      // Every request re-reads account status and role, so deactivation, role changes and
      // revocation take effect on the very next request (parity with has_live_staff_session).
      const { rows } = await db.query<Record<string, unknown>>(
        "select s.id::text as session_id, s.expires_at, s.last_seen_at, u.id::text as user_id, u.auth_user_id::text as subject, " +
        "u.email, u.full_name, u.role, u.must_change_password, u.is_protected_admin, u.password_hash " +
        "from public.sessions s join public.users u on u.id = s.user_id " +
        "where s.token_hash = $1 and s.revoked_at is null and s.expires_at > now() " +
        "and s.last_seen_at > now() - make_interval(secs => $2::double precision / 1000) and u.account_status = 'active'",
        [tokenHash, idleTimeoutMs]);
      const row = rows[0];
      if (!row || !roles.has(String(row.role))) return null;
      return {
        sessionId: String(row.session_id), userId: String(row.user_id), subject: String(row.subject),
        email: String(row.email), fullName: String(row.full_name), role: row.role as StaffRole,
        mustChangePassword: row.must_change_password === true, isProtectedAdmin: row.is_protected_admin === true,
        passwordHash: (row.password_hash as string | null) ?? null,
        expiresAt: asDate(row.expires_at), lastSeenAt: asDate(row.last_seen_at),
      };
    },
    async touchSession(sessionId) {
      await db.query("update public.sessions set last_seen_at = now() where id = $1::uuid and revoked_at is null", [sessionId]);
    },
    async revokeSession(tokenHash) {
      await db.query("update public.sessions set revoked_at = now() where token_hash = $1 and revoked_at is null", [tokenHash]);
    },
    async replacePasswordHash(userId, expectedHash, newHash) {
      const { rows } = await db.query("update public.users set password_hash = $3 where id = $1::bigint and password_hash = $2 returning id",
        [userId, expectedHash, newHash]);
      return rows.length === 1;
    },
    async recordSignIn(userId) {
      await db.query("update public.users set last_sign_in_at = now() where id = $1::bigint", [userId]);
    },
    async completePasswordChange(userId, expectedHash, newHash) {
      const { rows } = await db.query<{ ok: boolean }>("select public.staff_auth_complete_password_change($1::bigint, $2, $3) as ok",
        [userId, expectedHash, newHash]);
      return rows[0]?.ok === true;
    },
    async canManageStaff(subject) {
      const { rows } = await db.query<{ ok: boolean }>("select public.can_manage_staff_accounts($1::uuid) as ok", [subject]);
      return rows[0]?.ok === true;
    },
    async createStaff(actorSubject, { email, fullName, role, passwordHash }) {
      try {
        const { rows } = await db.query<{ id: string }>("select public.staff_auth_create($1::uuid, $2, $3, $4, $5)::text as id",
          [actorSubject, email, fullName, role, passwordHash]);
        return rows[0].id;
      } catch (error) {
        if ((error as { code?: string })?.code === "23505") throw new DuplicateStaffEmailError("Staff email already exists");
        throw error;
      }
    },
    async resetStaffPassword(actorSubject, staffId, passwordHash) {
      const { rows } = await db.query<{ ok: boolean }>("select public.staff_auth_reset_password($1::uuid, $2::bigint, $3) as ok",
        [actorSubject, staffId, passwordHash]);
      return rows[0]?.ok === true;
    },
    async deactivateStaff(actorSubject, staffId) {
      const { rows } = await db.query<{ ok: boolean }>("select public.staff_auth_deactivate($1::uuid, $2::bigint) as ok", [actorSubject, staffId]);
      return rows[0]?.ok === true;
    },
    async rateLimitHit(key, windowMs) {
      const { rows } = await db.query<{ hits: number; reset_at: unknown }>("select hits, reset_at from public.auth_rate_limit_hit($1, $2)", [key, windowMs]);
      return { hits: Number(rows[0].hits), resetAt: asDate(rows[0].reset_at) };
    },
    async rateLimitDecrement(key) {
      await db.query("update public.auth_rate_limits set hits = greatest(hits - 1, 0) where key = $1 and reset_at > now()", [key]);
    },
    async rateLimitReset(key) {
      await db.query("delete from public.auth_rate_limits where key = $1", [key]);
    },
    async purgeExpired() {
      await db.query("select public.staff_auth_purge_expired()");
    },
    async callAsStaff(session, name, args, result) {
      if (!transaction) throw new Error("callAsStaff needs a transaction runner");
      if (!FUNCTION_NAME.test(name)) throw new Error("Invalid function name");
      const keys = Object.keys(args);
      if (keys.some((key) => !FUNCTION_NAME.test(key))) throw new Error("Invalid argument name");
      // Named notation (p_x => $n) so omitted arguments keep their SQL defaults, as with PostgREST.
      const call = "public." + name + "(" + keys.map((key, index) => key + " => $" + (index + 1)).join(", ") + ")";
      const values = keys.map((key) => {
        const value = args[key];
        return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
      });
      const sql = result === "rows" ? "select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as result from " + call + " t"
        : result === "value" ? "select to_jsonb(" + call + ") as result" : "select " + call + " as result";
      const claims = JSON.stringify({ sub: session.subject, session_id: session.sessionId, role: "authenticated", aud: "authenticated" });
      return transaction(async (tx) => {
        await tx.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', 'authenticated', true)",
          [claims, session.subject]);
        await tx.query("set local role authenticated");
        const { rows } = await tx.query<{ result: unknown }>(sql, values);
        return result === "void" ? null : rows[0]?.result ?? null;
      });
    },
  };
}
