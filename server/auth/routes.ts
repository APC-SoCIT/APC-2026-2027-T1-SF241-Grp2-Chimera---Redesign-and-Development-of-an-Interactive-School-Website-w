/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95 staff sign-in API, replacing supabase.auth.signInWithPassword / getSession / signOut.
//   POST /api/auth/login     { email, password }              -> { access, expiresAt, user } + session cookie
//   GET  /api/auth/session                                    -> { access, expiresAt, user } | 401
//   POST /api/auth/logout                                     -> 204, session revoked
//   POST /api/auth/password  { temporaryPassword, password }  -> completes a forced password change
import express, { type Request } from "express";
import type { AuthConfig } from "./config.js";
import { hashPassword, isAcceptablePassword, verifyPassword } from "./passwords.js";
import { ipKey, limiter, PostgresRateLimitStore, type ClientIp } from "./rate-limit.js";
import { clearSessionCookie, describeSession, issueSession, loadSession, readSessionToken, requireJson, requireSameOrigin, requireStaff } from "./session.js";
import type { AuthStore, StaffSession } from "./store.js";
import { hashSessionToken } from "./tokens.js";

const WINDOW_MS = 15 * 60_000;
const INVALID_LOGIN = "Check your email and password, then try again.";

export type AuthApiDeps = { store: AuthStore; config: AuthConfig; clientIp?: ClientIp };

const defaultIp: ClientIp = req => req.ip ?? req.socket.remoteAddress ?? "0.0.0.0";

function normalizedEmail(value: unknown) {
  return typeof value === "string" ? value.trim().toLowerCase().slice(0, 254) : "";
}

export function createAuthApi({ store, config, clientIp = defaultIp }: AuthApiDeps) {
  const app = express.Router();
  const limiterStore = (prefix: string) => new PostgresRateLimitStore(store, config.rateLimitSecret, prefix);
  const json = express.json({ limit: "4kb" });
  const sameOrigin = requireSameOrigin(config);
  const noStore: express.RequestHandler = (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); };

  // All three login limits count FAILED attempts only (skipSuccessfulRequests: a response below 400 is
  // given back to the counter), so a school behind one public address is not locked out by its own
  // sign-ins, and a staff member is not locked out by their own logins.
  const tooMany = "Too many sign-in attempts. Wait a few minutes and try again.";
  // Per address: many failures from one address across any accounts (password spraying).
  const loginByIp = limiter({ store: limiterStore("login-ip"), windowMs: WINDOW_MS, limit: 60, skipSuccessfulRequests: true,
    message: tooMany, key: req => ipKey(clientIp, req) });
  // Strict limit per account AND address: guessing one account's password from one address stops
  // quickly, but failures from other addresses cannot lock the real owner out.
  const loginByAccountAndIp = limiter({ store: limiterStore("login-account-ip"), windowMs: WINDOW_MS, limit: 8, skipSuccessfulRequests: true,
    message: tooMany, key: (req: Request) => (normalizedEmail(req.body?.email) || "-") + "|" + ipKey(clientIp, req) });
  // Loose per-account ceiling across all addresses: only a very large distributed attack reaches it.
  const loginByAccount = limiter({ store: limiterStore("login-account"), windowMs: WINDOW_MS, limit: 100, skipSuccessfulRequests: true,
    message: tooMany, key: (req: Request) => normalizedEmail(req.body?.email) || "-" });
  const passwordLimiter = limiter({ store: limiterStore("password-change"), windowMs: WINDOW_MS, limit: 10,
    message: "Too many password attempts. Wait a few minutes and try again.",
    key: (req: Request) => (req.res?.locals.staff as StaffSession | undefined)?.userId ?? ipKey(clientIp, req) });

  app.use("/api/auth", noStore, sameOrigin);

  app.post("/api/auth/login", loginByIp, requireJson, json, loginByAccountAndIp, loginByAccount, async (req, res) => {
    const email = normalizedEmail(req.body?.email);
    const password = req.body?.password;
    if (!email || typeof password !== "string" || !password) {
      res.status(422).json({ message: "Enter your email and password." });
      return;
    }
    const account = await store.findCredentials(email);
    const check = await verifyPassword(account?.passwordHash, password);
    // Inactive, unknown and wrong-password accounts get the same answer and the same work.
    if (!account || !account.active || !check.ok) {
      res.status(401).json({ message: INVALID_LOGIN });
      return;
    }
    if (check.needsRehash && account.passwordHash) {
      await store.replacePasswordHash(account.id, account.passwordHash, await hashPassword(password));
    }
    // Always mint a new session (no fixation); drop any session this browser already had.
    const previous = readSessionToken(req, config);
    if (previous) await store.revokeSession(hashSessionToken(previous));
    const { token } = await issueSession(store, config, res, account.id, req.get("user-agent"));
    await store.recordSignIn(account.id);
    if (Math.random() < 0.05) void store.purgeExpired().catch(() => {});
    const session = await store.findSession(hashSessionToken(token), config.idleTimeoutMs);
    if (!session) throw new Error("New session could not be read back");
    res.json(describeSession(session, config));
  });

  app.get("/api/auth/session", async (req, res) => {
    const session = await loadSession(store, config, req);
    if (!session) {
      clearSessionCookie(res, config);
      res.status(401).json({ message: "Not signed in." });
      return;
    }
    res.json(describeSession(session, config));
  });

  app.post("/api/auth/logout", async (req, res) => {
    const token = readSessionToken(req, config);
    if (token) await store.revokeSession(hashSessionToken(token));
    clearSessionCookie(res, config);
    res.status(204).end();
  });

  app.post("/api/auth/password", requireStaff(store, config, { allowPasswordChange: true }), passwordLimiter, requireJson, json, async (req, res) => {
    const staff = res.locals.staff as StaffSession;
    const outcome = await completeForcedPasswordChange(store, config, res, staff, req.body?.temporaryPassword, req.body?.password, req.get("user-agent"));
    res.status(outcome.status).json(outcome.body);
  });

  return app;
}

// Shared by /api/auth/password and the legacy /api/staff/accounts "complete-password-change"
// action, so the existing password-change screen keeps working during the cutover.
export async function completeForcedPasswordChange(
  store: AuthStore, config: AuthConfig, res: express.Response, staff: StaffSession,
  temporaryPassword: unknown, password: unknown, userAgent?: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!staff.mustChangePassword || !staff.passwordHash) {
    return { status: 403, body: { message: "This session has no pending staff password reset." } };
  }
  if (typeof temporaryPassword !== "string" || !temporaryPassword || Buffer.byteLength(temporaryPassword) > 72 ||
    !isAcceptablePassword(password) || password === temporaryPassword) {
    return { status: 422, body: { message: "Choose a different password of at least 12 characters and at most 72 bytes." } };
  }
  const check = await verifyPassword(staff.passwordHash, temporaryPassword);
  if (!check.ok) return { status: 403, body: { message: "Check your temporary password and try again." } };
  const changed = await store.completePasswordChange(staff.userId, staff.passwordHash, await hashPassword(password));
  if (!changed) return { status: 409, body: { message: "The password reset has changed. Sign in again." } };
  // Every session was revoked in the same statement; continue on a fresh one.
  const { token } = await issueSession(store, config, res, staff.userId, userAgent);
  const fresh = await store.findSession(hashSessionToken(token), config.idleTimeoutMs);
  return { status: 200, body: { message: "Password updated.", ...(fresh ? describeSession(fresh, config) : {}) } };
}
