/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// Wiring for Express/Vercel. Builds lazily on the first owned request so deployment builds and
// unrelated functions never need auth settings. Before building, it checks that the native
// argon2 module loads; if not, every owned route answers 503 and the cause is logged loudly.
import express from "express";
import { AuthConfigurationError, authConfig, type AuthConfig } from "./config.js";
import { authPool, pgTransaction } from "./database.js";
import { passwordHasherStatus, PasswordHasherUnavailableError } from "./passwords.js";
import { createPortalApi } from "./portal.js";
import type { ClientIp } from "./rate-limit.js";
import { createAuthApi } from "./routes.js";
import { createSessionStaffAccountsApi } from "./staff-accounts.js";
import { supabaseStaffStorage, type StaffStorage } from "./storage.js";
import { createPgAuthStore, type AuthStore } from "./store.js";

export { requireStaff, requireSameOrigin, isAllowedWrite, loadSession, describeSession } from "./session.js";
export { callStaffFunction, functionErrorResponse } from "./staff-functions.js";
export type { AuthStore, StaffSession } from "./store.js";
export type { AuthConfig } from "./config.js";

export type AuthDeps = { store: AuthStore; config: AuthConfig; storage?: () => StaffStorage };
export type AuthDepsSource = AuthDeps | (() => AuthDeps);

export function authDepsFromEnv(env: NodeJS.ProcessEnv = process.env): AuthDeps {
  const config = authConfig(env);
  const pool = authPool(env.DATABASE_URL, env.DATABASE_SSL_CA);
  let storage: StaffStorage | undefined;
  return {
    config,
    store: createPgAuthStore(pool, pgTransaction(pool)),
    storage: () => (storage ??= supabaseStaffStorage(env)),
  };
}

export function resolveAuthDeps(source: AuthDepsSource): AuthDeps {
  return typeof source === "function" ? source() : source;
}

/** Startup/health check: logs a clear error and returns false if staff sign-in cannot work. */
export async function checkAuthRuntime(log: (message: string) => void = console.error): Promise<boolean> {
  const status = await passwordHasherStatus();
  if (!status.ok) log("SC-95 STAFF SIGN-IN DISABLED: " + status.error);
  return status.ok;
}

/** Error class and a short code only (SQLSTATE or system code such as ECONNREFUSED): never the message, which can carry values. */
export function describeFailure(error: unknown): string {
  const name = error instanceof Error ? error.constructor.name : typeof error;
  const code = (error as { code?: unknown } | null)?.code;
  const safeName = /^[A-Za-z0-9_]{1,40}$/.test(name) ? name : "Error";
  return safeName + (typeof code === "string" && /^[A-Za-z0-9_]{1,24}$/.test(code) ? " code=" + code : "");
}

function errorHandler(): express.ErrorRequestHandler {
  // Express identifies error middleware by arity.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  return (error, _req, res, _next) => {
    if (error?.type === "entity.parse.failed" || error?.type === "entity.too.large") {
      res.status(error.status ?? 400).json({ message: "Invalid request." });
      return;
    }
    if (error instanceof AuthConfigurationError || error instanceof PasswordHasherUnavailableError) console.error("SC-95: " + error.message);
    else console.error("Staff request failed: " + describeFailure(error));
    res.status(503).json({ message: "Staff sign-in is temporarily unavailable. Try again shortly." });
  };
}

export type AuthAppOptions = { clientIp?: ClientIp; auth?: boolean; staffAccounts?: boolean; portal?: boolean };

export function createAuthApp(deps: AuthDepsSource, options: AuthAppOptions = {}) {
  const app = express();
  app.disable("x-powered-by");
  const auth = options.auth !== false;
  let router: express.Router | undefined;
  let building: Promise<express.Router> | undefined;
  // One set of deps (one pg pool) per instance, shared by health and the routes.
  let resolvedDeps: AuthDeps | undefined;
  const getDeps = () => (resolvedDeps ??= resolveAuthDeps(deps));

  async function build() {
    if (!(await checkAuthRuntime())) throw new PasswordHasherUnavailableError("argon2 native module failed to load. Staff sign-in is disabled.");
    const resolved = getDeps();
    const next = express.Router();
    if (auth) next.use(createAuthApi({ ...resolved, clientIp: options.clientIp }));
    if (options.staffAccounts) next.use(createSessionStaffAccountsApi(resolved));
    if (options.portal) next.use(createPortalApi(resolved));
    return next;
  }

  if (auth) {
    // Health stays reachable when the router cannot be built, so a broken binary is visible.
    app.get("/api/auth/health", async (_req, res) => {
      res.set("Cache-Control", "no-store");
      const status = await passwordHasherStatus();
      if (!status.ok) console.error("SC-95 STAFF SIGN-IN DISABLED: " + status.error);
      let configured = true;
      try { getDeps(); } catch (error) {
        configured = false;
        console.error("SC-95 STAFF SIGN-IN DISABLED: " + (error instanceof AuthConfigurationError ? error.message : "auth backend is not configured"));
      }
      const ok = status.ok && configured;
      res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "unavailable", passwordHasher: status.ok ? "argon2id" : "unavailable", configured });
    });
  }

  app.use((req, res, next) => {
    const owned = (auth && (req.path === "/api/auth" || req.path.startsWith("/api/auth/"))) ||
      (options.staffAccounts === true && req.path === "/api/staff/accounts") ||
      (options.portal === true && req.path.startsWith("/api/portal/"));
    if (!owned) { next(); return; }
    if (router) { router(req, res, next); return; }
    building ??= build();
    building.then((built) => { router = built; built(req, res, next); }, (error) => { building = undefined; next(error); });
  });
  app.use(errorHandler());
  return app;
}
