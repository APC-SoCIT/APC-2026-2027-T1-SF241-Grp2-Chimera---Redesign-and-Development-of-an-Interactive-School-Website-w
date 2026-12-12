/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// End-to-end SC-95 check: real migrations in PGlite, the pg-backed store and the HTTP API.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import bcrypt from "bcryptjs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authConfig } from "./config";
import { createAuthApp } from "./index";
import { createPgAuthStore, type Queryable } from "./store";

const ORIGIN = "https://sncs.example";
const ids = {
  owner: "00000000-0000-4000-8000-000000000001",
  manager: "00000000-0000-4000-8000-000000000002",
  teacher: "00000000-0000-4000-8000-000000000003",
  banned: "00000000-0000-4000-8000-000000000004",
  unlinked: "00000000-0000-4000-8000-000000000005",
};
const migration = (name: string) => readFileSync(new URL("../../supabase/migrations/" + name, import.meta.url), "utf8");

describe("SC-95 Express staff auth on the migrated schema", () => {
  let db: PGlite;
  let app: ReturnType<typeof createAuthApp>;
  const config = authConfig({ APP_ORIGIN: ORIGIN, IP_HASH_SECRET: "i".repeat(32) });

  const cookieFrom = (res: request.Response) => {
    const raw = ([] as string[]).concat(res.headers["set-cookie"] ?? []).find(value => value.startsWith(config.cookieName + "="));
    return raw?.split(";")[0] ?? "";
  };
  const login = (email: string, password: string, ip = "198.51.100.1") => request(app).post("/api/auth/login")
    .set("Origin", ORIGIN).set("X-Test-Ip", ip).send({ email, password });
  const session = (cookie: string) => request(app).get("/api/auth/session").set("Cookie", cookie);
  const accounts = (cookie: string, body: Record<string, unknown>) => request(app).post("/api/staff/accounts")
    .set("Origin", ORIGIN).set("Cookie", cookie).send(body);
  const staffId = async (subject: string) =>
    (await db.query<{ id: string }>("select id::text from public.users where auth_user_id = $1", [subject])).rows[0].id;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(String.raw`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb,
        encrypted_password text, banned_until timestamptz, updated_at timestamptz default now());
      create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id));
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as
        $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    `);
    const schema = readFileSync(new URL("../../supabase/reference/SNCS_Schema_Final.sql", import.meta.url), "utf8");
    await db.exec(schema.slice(schema.indexOf("CREATE TABLE users ("), schema.indexOf("-- 2. WEBSITE CONTENT")));
    for (const name of ["202611130001_sc13_admin_auth.sql", "202611140001_sc20_staff_portal_role.sql",
      "202611140002_sc18_manage_staff_accounts.sql", "202611140004_sc19_sc30_staff_access.sql",
      "202611190001_academic_coordinator_access.sql", "202611260003_sc56_protected_admin.sql"]) await db.exec(migration(name));

    // Supabase-era data: bcrypt in auth.users, staff rows linked by auth_user_id.
    const accountsSeed: [string, string, string, string | null, boolean][] = [
      [ids.owner, "Owner", "admin", bcrypt.hashSync("owner-password-1", 10), false],
      [ids.manager, "Manager", "admin", bcrypt.hashSync("manager-password", 4), false],
      [ids.teacher, "Teacher", "teacher", bcrypt.hashSync("teacher-password", 4).replace(/^\$2b\$/, "$2a$"), false],
      [ids.banned, "Banned", "registrar", bcrypt.hashSync("banned-password1", 4), true],
    ];
    for (const [id, name, role, hash, banned] of accountsSeed) {
      await db.query("insert into auth.users (id, email, encrypted_password, banned_until) values ($1, $2, $3, $4)",
        [id, name.toLowerCase() + "@sncs.example", hash, banned ? new Date(Date.now() + 86_400_000).toISOString() : null]);
      await db.query("insert into public.users (email, full_name, role, auth_user_id, manage_staff_accounts) values ($1, $2, $3, $4, $3 = 'admin')",
        [name.toLowerCase() + "@sncs.example", name, role, id]);
    }
    await db.query("insert into public.users (email, full_name, role) values ('legacy@sncs.example', 'Legacy', 'teacher')");
    await db.query("update public.users set is_protected_admin = true where auth_user_id = $1", [ids.owner]);

    await db.exec(migration("202612120001_sc95_express_auth.sql"));
    const ip = (req: request.Request | import("express").Request) => (req as import("express").Request).get("x-test-ip") ?? "198.51.100.1";
    app = createAuthApp({ config, store: createPgAuthStore(db as unknown as Queryable) }, { clientIp: ip, staffAccounts: true });
  }, 60_000);
  afterAll(async () => { await db?.close(); });

  it("copies Supabase bcrypt hashes, keeps subject UUIDs, detaches auth.users and is safe to re-run", async () => {
    const { rows } = await db.query<{ full_name: string; password_hash: string | null; account_status: string; auth_user_id: string }>(
      "select full_name, password_hash, account_status, auth_user_id::text from public.users order by id");
    expect(rows.map(row => [row.full_name, row.account_status])).toEqual([
      ["Owner", "active"], ["Manager", "active"], ["Teacher", "active"], ["Banned", "inactive"], ["Legacy", "active"],
    ]);
    for (const row of rows.slice(0, 4)) expect(row.password_hash).toMatch(/^\$2[ab]\$(04|10)\$/);
    expect(rows[4].password_hash).toBeNull(); // no Supabase login: needs an Admin reset after cutover
    expect(rows[0].auth_user_id).toBe(ids.owner);
    expect(rows[4].auth_user_id).toMatch(/^[0-9a-f-]{36}$/); // backfilled subject for an unlinked row
    // No FK to auth.users any more: Express-created staff need no Supabase Auth row.
    await db.query("insert into public.users (email, full_name, role, auth_user_id) values ('x@sncs.example', 'X', 'teacher', $1)", [ids.unlinked]);
    await db.query("delete from public.users where auth_user_id = $1", [ids.unlinked]);
    // Re-running (cutover re-sync) changes nothing and never overwrites an argon2id hash.
    await db.query("update public.users set password_hash = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA' where auth_user_id = $1", [ids.banned]);
    await db.exec(migration("202612120001_sc95_express_auth.sql"));
    expect((await db.query<{ password_hash: string }>("select password_hash from public.users where auth_user_id = $1", [ids.banned])).rows[0].password_hash)
      .toMatch(/^\$argon2id\$/);
    await expect(db.query("update public.users set password_hash = 'plaintext' where auth_user_id = $1", [ids.banned])).rejects.toMatchObject({ code: "23514" });
  });

  it("signs in with a migrated bcrypt password, upgrades it to argon2id and sets a hardened cookie", async () => {
    const res = await login("Teacher@SNCS.example ", "teacher-password");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ access: "teacher", user: { subject: ids.teacher, email: "teacher@sncs.example", role: "teacher" } });
    expect(res.headers["cache-control"]).toBe("no-store");
    const header = ([] as string[]).concat(res.headers["set-cookie"]).join(";");
    expect(header).toMatch(/__Host-sncs_staff=[A-Za-z0-9_-]{43}/);
    expect(header).toMatch(/HttpOnly/); expect(header).toMatch(/Secure/); expect(header).toMatch(/SameSite=Lax/); expect(header).toMatch(/Path=\//);
    const { rows } = await db.query<{ password_hash: string; last_sign_in_at: Date | null }>(
      "select password_hash, last_sign_in_at from public.users where auth_user_id = $1", [ids.teacher]);
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$/);
    expect(rows[0].last_sign_in_at).not.toBeNull();
    // Only the digest is stored.
    const token = cookieFrom(res).split("=")[1];
    expect((await db.query("select 1 from public.sessions where token_hash = $1", [token])).rows).toHaveLength(0);
    expect((await session(cookieFrom(res))).body).toMatchObject({ access: "teacher" });
    expect((await login("teacher@sncs.example", "teacher-password")).status).toBe(200); // argon2id now
  });

  it("gives unknown, wrong-password, inactive and unlinked accounts the same answer", async () => {
    const answers = await Promise.all([
      login("nobody@sncs.example", "whatever-password", "198.51.100.2"),
      login("manager@sncs.example", "not-the-password", "198.51.100.2"),
      login("banned@sncs.example", "banned-password1", "198.51.100.2"),
      login("legacy@sncs.example", "any-password-at-all", "198.51.100.2"),
    ]);
    for (const res of answers) expect([res.status, res.body.message]).toEqual([401, "Check your email and password, then try again."]);
  });

  it("refuses cross-site writes (CSRF) and malformed bodies", async () => {
    expect((await request(app).post("/api/auth/login").send({ email: "manager@sncs.example", password: "manager-password" })).status).toBe(403);
    expect((await request(app).post("/api/auth/login").set("Origin", "https://evil.example").send({})).status).toBe(403);
    expect((await request(app).post("/api/auth/login").set("Origin", ORIGIN).set("Content-Type", "application/json").send("{bad")).status).toBe(400);
  });

  it("logs out by revoking the session server-side", async () => {
    const cookie = cookieFrom(await login("manager@sncs.example", "manager-password"));
    expect((await session(cookie)).status).toBe(200);
    const out = await request(app).post("/api/auth/logout").set("Origin", ORIGIN).set("Cookie", cookie);
    expect(out.status).toBe(204);
    expect((await session(cookie)).status).toBe(401);
  });

  it("expires idle sessions and sessions past their absolute lifetime", async () => {
    const idle = cookieFrom(await login("manager@sncs.example", "manager-password"));
    await db.query("update public.sessions set last_seen_at = now() - interval '3 hours' where revoked_at is null and user_id = (select id from public.users where auth_user_id = $1)", [ids.manager]);
    expect((await session(idle)).status).toBe(401);
    const old = cookieFrom(await login("manager@sncs.example", "manager-password"));
    await db.query("update public.sessions set expires_at = now() - interval '1 second' where revoked_at is null and user_id = (select id from public.users where auth_user_id = $1)", [ids.manager]);
    expect((await session(old)).status).toBe(401);
  });

  it("creates staff, rejects duplicates and non-managers, and audits the creation", async () => {
    const manager = cookieFrom(await login("manager@sncs.example", "manager-password"));
    const created = await accounts(manager, { email: "New.Teacher@sncs.example", fullName: "New Teacher", role: "academic_coordinator", password: "a-strong-password" });
    expect([created.status, created.body]).toEqual([201, { message: "Staff account created." }]);
    expect((await accounts(manager, { email: "new.teacher@sncs.example", fullName: "Again", role: "teacher", password: "a-strong-password" })).status).toBe(409);
    expect((await accounts(manager, { email: "bad", fullName: "", role: "owner", password: "short" })).status).toBe(422);
    const fresh = await login("new.teacher@sncs.example", "a-strong-password");
    expect(fresh.body.access).toBe("academic_coordinator");
    expect((await accounts(cookieFrom(fresh), { email: "y@sncs.example", fullName: "Y", role: "teacher", password: "a-strong-password" })).status).toBe(403);
    expect((await accounts("", { action: "deactivate", staffId: "1" })).status).toBe(401);
    expect((await db.query("select 1 from public.audit_logs where action = 'account.create'")).rows).toHaveLength(1);
  });

  it("resets a password: revokes sessions now, forces a change, then restores role access", async () => {
    const manager = cookieFrom(await login("manager@sncs.example", "manager-password"));
    const teacherBefore = cookieFrom(await login("teacher@sncs.example", "teacher-password"));
    const reset = await accounts(manager, { action: "reset-password", staffId: await staffId(ids.teacher) });
    expect(reset.status).toBe(200);
    const temporaryPassword = reset.body.temporaryPassword as string;
    expect(temporaryPassword).toMatch(/aA1!$/);
    expect((await session(teacherBefore)).status).toBe(401);
    expect((await login("teacher@sncs.example", "teacher-password")).status).toBe(401);

    const temp = await login("teacher@sncs.example", temporaryPassword);
    expect(temp.body.access).toBe("password-change");
    const tempCookie = cookieFrom(temp);
    const change = (body: Record<string, unknown>) => request(app).post("/api/auth/password").set("Origin", ORIGIN).set("Cookie", tempCookie).send(body);
    expect((await change({ temporaryPassword: "wrong-temporary", password: "brand-new-password" })).status).toBe(403);
    expect((await change({ temporaryPassword, password: temporaryPassword })).status).toBe(422);
    const done = await change({ temporaryPassword, password: "brand-new-password" });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ message: "Password updated.", access: "teacher" });
    expect((await session(tempCookie)).status).toBe(401); // rotated
    expect((await session(cookieFrom(done))).body.access).toBe("teacher");
    expect((await login("teacher@sncs.example", temporaryPassword)).status).toBe(401);
    expect((await db.query("select 1 from public.audit_logs where action = 'account.password_reset'")).rows).toHaveLength(1);
  });

  it("deactivates with immediate session revocation and protects the top-level Admin and self", async () => {
    const manager = cookieFrom(await login("manager@sncs.example", "manager-password"));
    const teacher = cookieFrom(await login("teacher@sncs.example", "brand-new-password"));
    for (const [action, target] of [["deactivate", ids.owner], ["reset-password", ids.owner], ["deactivate", ids.manager]]) {
      expect((await accounts(manager, { action, staffId: await staffId(target) })).status).toBe(403);
    }
    expect((await accounts(manager, { action: "deactivate", staffId: "abc" })).status).toBe(422);
    const off = await accounts(manager, { action: "deactivate", staffId: await staffId(ids.teacher) });
    expect([off.status, off.body]).toEqual([200, { message: "Staff account deactivated." }]);
    expect((await session(teacher)).status).toBe(401);
    expect((await login("teacher@sncs.example", "brand-new-password")).status).toBe(401);
    // A manager cannot use the browser roles to call the server-only workflows.
    await expect(db.transaction(async tx => {
      await tx.exec("set local role authenticated");
      return tx.query("select public.staff_auth_deactivate($1, 1)", [ids.manager]);
    })).rejects.toMatchObject({ code: "42501" });
  });

  it("a failure flood from other addresses cannot lock the real owner out", async () => {
    // Exact review scenario: 10 bad passwords for the protected Admin from 10 different addresses...
    for (let i = 0; i < 10; i++) expect((await login("owner@sncs.example", "wrong-" + i, "203.0.113." + i)).status).toBe(401);
    // ...then the correct password from a new address still signs in.
    const owner = await login("owner@sncs.example", "owner-password-1", "203.0.113.200");
    expect([owner.status, owner.body.access]).toEqual([200, "admin"]);
  });

  it("still stops guessing one account from one address (strict email + address limit)", async () => {
    const ip = "203.0.113.50";
    const statuses: number[] = [];
    for (let i = 0; i < 9; i++) statuses.push((await login("manager@sncs.example", "guess-" + i, ip)).status);
    expect(statuses.slice(0, 8).every(status => status === 401)).toBe(true);
    expect(statuses[8]).toBe(429);
    // Even the right password is refused from that address until the window passes...
    expect((await login("manager@sncs.example", "manager-password", ip)).status).toBe(429);
    // ...but not from another address, and other accounts on the same address are unaffected.
    expect((await login("manager@sncs.example", "manager-password", "203.0.113.51")).status).toBe(200);
    expect((await login("owner@sncs.example", "owner-password-1", ip)).status).toBe(200);
  });

  it("does not count successful sign-ins: 65 logins from one address (one shared school IP) all succeed", async () => {
    for (let i = 0; i < 65; i++) {
      const res = await login("owner@sncs.example", "owner-password-1", "203.0.113.99");
      if (res.status !== 200) throw new Error("sign-in " + (i + 1) + " answered " + res.status);
    }
    // Failures from that address are still counted per address (60 allowed).
    const failures: number[] = [];
    for (let i = 0; i < 61; i++) failures.push((await login("nobody" + i + "@sncs.example", "x-password-wrong", "203.0.113.98")).status);
    expect(failures.slice(0, 60).every(status => status === 401)).toBe(true);
    expect(failures[60]).toBe(429);
  }, 120_000);

  it("requires JSON bodies on the auth routes (415)", async () => {
    const res = await request(app).post("/api/auth/login").set("Origin", ORIGIN).set("X-Test-Ip", "203.0.113.60")
      .type("text/plain").send(JSON.stringify({ email: "teacher@sncs.example", password: "teacher-password" }));
    expect(res.status).toBe(415);
    const cookie = cookieFrom(await login("manager@sncs.example", "manager-password", "203.0.113.61"));
    expect((await request(app).post("/api/staff/accounts").set("Origin", ORIGIN).set("Cookie", cookie)
      .type("text/plain").send("{}")).status).toBe(415);
  });
});
