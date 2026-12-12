/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95: if the argon2 native binary cannot load (e.g. a missing prebuild on the deploy target),
// staff sign-in must fail loudly and closed: a clear log line, 503 on auth routes and health.
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("argon2", () => { throw new Error("Cannot find module 'argon2.node' (simulated missing native binary)"); });

const { passwordHasherStatus, hashPassword, PasswordHasherUnavailableError } = await import("./passwords");
const { checkAuthRuntime, createAuthApp } = await import("./index");
const { fakeAuth, TEST_ORIGIN } = await import("./test-support");

describe("argon2 native module unavailable", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("reports the hasher as unavailable with a clear reason", async () => {
    const status = await passwordHasherStatus();
    expect(status.ok).toBe(false);
    await expect(hashPassword("long-enough-password")).rejects.toBeInstanceOf(PasswordHasherUnavailableError);
  });

  it("logs a loud startup error", async () => {
    const log = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await checkAuthRuntime(log)).toBe(false);
    expect(log.mock.calls.flat().join(" ")).toMatch(/SC-95 STAFF SIGN-IN DISABLED/);
  });

  it("answers 503 on sign-in and health instead of crashing or accepting logins", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = createAuthApp(fakeAuth().deps, { clientIp: () => "198.51.100.1" });
    const login = await request(app).post("/api/auth/login").set("Origin", TEST_ORIGIN).send({ email: "a@sncs.example", password: "long-enough-password" });
    expect(login.status).toBe(503);
    expect(JSON.stringify(login.body)).not.toMatch(/argon2\.node|stack/);
    expect((await request(app).get("/api/auth/health")).status).toBe(503);
    expect(errors).toHaveBeenCalled();
  });
});
