/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261113
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261212 (SC-95: backend session cookie instead of Supabase Auth)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  completeStaffPasswordChange, getStaffPortalRole, getStaffSession, onStaffSessionEnded, signInStaff, signOutStaff, StaffSignInError,
} from "./staff-auth";

const fetchMock = vi.fn<typeof fetch>();
const reply = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const session = (access: string) => ({
  access, expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  user: { id: "1", subject: "s", email: "a@sncs.example", fullName: "Ana", role: access === "password-change" ? "teacher" : access, isProtectedAdmin: false },
});

beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("staff session access", () => {
  it.each(["admin", "registrar", "teacher", "academic_coordinator", "password-change"])("keeps a session with %s access", async (access) => {
    fetchMock.mockResolvedValue(reply(200, session(access)));
    await expect(getStaffPortalRole()).resolves.toBe(access);
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/session", expect.objectContaining({ credentials: "same-origin", cache: "no-store" }));
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.stringify(init.headers)).not.toMatch(/Authorization/i);
  });

  it("denies access without a backend session", async () => {
    fetchMock.mockResolvedValue(reply(401, { message: "Sign in." }));
    await expect(getStaffPortalRole()).resolves.toBeNull();
  });

  it("denies an expired or malformed session answer", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { ...session("admin"), expiresAt: new Date(Date.now() - 1000).toISOString() }));
    await expect(getStaffSession()).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(reply(200, { ...session("admin"), access: "superuser" }));
    await expect(getStaffSession()).resolves.toBeNull();
  });

  it("throws when the role check is unavailable so the guard fails closed", async () => {
    fetchMock.mockResolvedValue(reply(503, { message: "down" }));
    await expect(getStaffPortalRole()).rejects.toThrow();
  });
});

describe("staff sign-in, sign-out and forced password change", () => {
  it("signs in with the backend and returns the server's access", async () => {
    fetchMock.mockResolvedValue(reply(200, session("registrar")));
    await expect(signInStaff("a@sncs.example", "long-enough-password")).resolves.toBe("registrar");
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/login", expect.objectContaining({
      method: "POST", credentials: "same-origin", body: JSON.stringify({ email: "a@sncs.example", password: "long-enough-password" }),
    }));
  });

  it("gives the same null answer for wrong, unknown and deactivated accounts", async () => {
    fetchMock.mockResolvedValueOnce(reply(401, { message: "Invalid email or password." })).mockResolvedValueOnce(reply(422, {}));
    await expect(signInStaff("a@sncs.example", "x")).resolves.toBeNull();
    await expect(signInStaff("", "")).resolves.toBeNull();
  });

  it("reports rate limiting and outages as errors", async () => {
    fetchMock.mockResolvedValueOnce(reply(429, { message: "Too many sign-in attempts." }));
    await expect(signInStaff("a@sncs.example", "long-enough-password")).rejects.toBeInstanceOf(StaffSignInError);
    fetchMock.mockResolvedValueOnce(reply(503, {}));
    await expect(signInStaff("a@sncs.example", "long-enough-password")).rejects.toThrow("unavailable");
  });

  it("signs out on the server and tells open views the session ended", async () => {
    const ended = vi.fn();
    const stop = onStaffSessionEnded(ended);
    fetchMock.mockResolvedValue(reply(204));
    await signOutStaff();
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", expect.objectContaining({ method: "POST", credentials: "same-origin" }));
    expect(ended).toHaveBeenCalledOnce();
    stop();
    fetchMock.mockResolvedValue(reply(500));
    await expect(signOutStaff()).rejects.toThrow();
  });

  it("completes the forced password change and surfaces the server message on failure", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { message: "Password updated.", access: "teacher" }));
    await expect(completeStaffPasswordChange("temp-password-1", "brand-new-password")).resolves.toEqual({ ok: true });
    fetchMock.mockResolvedValueOnce(reply(403, { message: "The temporary password is incorrect." }));
    await expect(completeStaffPasswordChange("wrong", "brand-new-password")).resolves.toEqual({ ok: false, message: "The temporary password is incorrect." });
  });
});
