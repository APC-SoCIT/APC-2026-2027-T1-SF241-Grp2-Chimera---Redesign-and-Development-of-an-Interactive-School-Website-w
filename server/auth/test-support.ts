/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// Test helpers: an in-memory AuthDeps with fixed sessions, for route tests that do not need
// the database (scheduler gateway, status email). Not imported by any runtime module.
import { authConfig } from "./config.js";
import type { AuthDeps } from "./index.js";
import type { AuthStore, FunctionResult, StaffSession } from "./store.js";
import { hashSessionToken } from "./tokens.js";
import type { StaffRole } from "./types.js";

export const TEST_ORIGIN = "http://localhost:5173";

export function fakeSession(role: StaffRole, overrides: Partial<StaffSession> = {}): StaffSession {
  return {
    sessionId: "00000000-0000-4000-8000-00000000aaaa", userId: "7", subject: "00000000-0000-4000-8000-0000000000" + role.length.toString().padStart(2, "0"),
    email: role + "@sncs.example", fullName: "Test " + role, role, mustChangePassword: false, isProtectedAdmin: false,
    passwordHash: null, expiresAt: new Date(Date.now() + 3_600_000), lastSeenAt: new Date(), ...overrides,
  };
}

export type FakeCall = (name: string, args: Record<string, unknown>, session: StaffSession, result: FunctionResult) => unknown;

export function fakeAuth(options: { sessions?: Record<string, StaffSession>; call?: FakeCall; allowedOrigins?: string } = {}) {
  const config = authConfig({ ALLOWED_ORIGINS: options.allowedOrigins ?? TEST_ORIGIN, AUTH_RATE_LIMIT_SECRET: "t".repeat(32) });
  const tokens = new Map<string, StaffSession>();
  const tokenFor = (label: string) => (label + "_".repeat(43)).slice(0, 43).replace(/[^A-Za-z0-9_-]/g, "_");
  for (const [label, session] of Object.entries(options.sessions ?? {})) tokens.set(hashSessionToken(tokenFor(label)), session);
  const missing = () => { throw new Error("Not available in the fake auth store"); };
  const store = new Proxy({
    async findSession(hash: string) { const s = tokens.get(hash); return s ? { ...s } : null; },
    async touchSession() {},
    async callAsStaff(session: StaffSession, name: string, args: Record<string, unknown>, result: FunctionResult) {
      if (!options.call) missing();
      return options.call!(name, args, session, result);
    },
  } as Partial<AuthStore>, { get: (target, key) => key === "then" ? undefined : (target as Record<string | symbol, unknown>)[key] ?? missing }) as AuthStore;
  const deps: AuthDeps = { config, store };
  return { deps, config, cookie: (label: string) => config.cookieName + "=" + tokenFor(label) };
}
