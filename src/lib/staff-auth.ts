/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261113
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261212 (SC-95: backend session cookie replaces Supabase Auth)
 */
import { notifyStaffSessionEnded, onStaffSessionEnded } from "./staff-api";

export type StaffRole = "admin" | "registrar" | "teacher" | "academic_coordinator";
export type StaffAccess = StaffRole | "password-change";
export const staffDashboard = {
  admin: "admin-dashboard",
  registrar: "registrar-dashboard",
  teacher: "teacher-dashboard",
  academic_coordinator: "academic-coordinator-dashboard",
} as const satisfies Record<StaffRole, string>;

export type StaffSession = {
  access: StaffAccess;
  /** When the session ends unless renewed by activity (the earlier of idle and absolute expiry). */
  expiresAt: string;
  user: { id: string; subject: string; email: string; fullName: string; role: StaffRole; isProtectedAdmin: boolean };
};

export { onStaffSessionEnded };

const accessValues = new Set(["admin", "registrar", "teacher", "academic_coordinator", "password-change"]);
const json = { Accept: "application/json", "Content-Type": "application/json" };

function parseSession(payload: unknown): StaffSession | null {
  const value = payload as Partial<StaffSession> | null;
  if (!value || !accessValues.has(String(value.access)) || typeof value.expiresAt !== "string" || !value.user) return null;
  if (!(Date.parse(value.expiresAt) > Date.now())) return null;
  return value as StaffSession;
}

// Staff Session START
/** The backend re-reads the account and session on every call: deactivation and role changes apply at once. */
export async function getStaffSession(): Promise<StaffSession | null> {
  const response = await fetch("/api/auth/session", { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("Staff access could not be verified.");
  return parseSession(await response.json());
}

export async function getStaffPortalRole(): Promise<StaffAccess | null> {
  return (await getStaffSession())?.access ?? null;
}
// Staff Session END

export class StaffSignInError extends Error {}

// Staff Sign-in START
export async function signInStaff(email: string, password: string): Promise<StaffAccess | null> {
  const response = await fetch("/api/auth/login", { method: "POST", credentials: "same-origin", headers: json, body: JSON.stringify({ email, password }) });
  // Unknown, wrong-password and deactivated accounts all get the same answer.
  if (response.status === 401 || response.status === 422) return null;
  const payload = await response.json().catch(() => null) as { message?: unknown } | null;
  if (response.status === 429) throw new StaffSignInError(typeof payload?.message === "string" ? payload.message : "Too many sign-in attempts. Wait a few minutes and try again.");
  if (!response.ok) throw new Error("Staff sign-in is unavailable.");
  const session = parseSession(payload);
  if (!session) throw new Error("Staff access could not be verified.");
  return session.access;
}
// Staff Sign-in END

// Staff Sign-out START
/** Revokes the session on the server and clears the cookie. */
export async function signOutStaff(): Promise<void> {
  const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin", headers: { Accept: "application/json" } });
  if (!response.ok && response.status !== 401) throw new Error("Could not sign out.");
  notifyStaffSessionEnded();
}
// Staff Sign-out END

/** Completes the forced change after an Admin reset; the backend rotates the session. */
export async function completeStaffPasswordChange(temporaryPassword: string, password: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const response = await fetch("/api/auth/password", { method: "POST", credentials: "same-origin", headers: json,
    body: JSON.stringify({ temporaryPassword, password }) });
  if (response.ok) return { ok: true };
  const payload = await response.json().catch(() => null) as { message?: unknown } | null;
  return { ok: false, message: typeof payload?.message === "string" ? payload.message : "Could not update the password. Sign in again to retry." };
}
