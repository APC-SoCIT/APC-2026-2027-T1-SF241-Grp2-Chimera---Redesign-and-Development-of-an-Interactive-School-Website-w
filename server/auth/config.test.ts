/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { AuthConfigurationError, authConfig } from "./config";
import { createAuthApp } from "./index";
import { fakeAuth } from "./test-support";

const secret = "r".repeat(32);

describe("SC-95 auth configuration", () => {
  it("uses a __Host- Secure cookie on https and sane default timeouts", () => {
    const config = authConfig({ APP_ORIGIN: "https://sncs.example", IP_HASH_SECRET: secret });
    expect(config).toMatchObject({ secureCookies: true, cookieName: "__Host-sncs_staff", idleTimeoutMs: 7_200_000, absoluteTimeoutMs: 43_200_000 });
  });

  it("allows plain http only for localhost development", () => {
    expect(authConfig({ APP_ORIGIN: "http://localhost:5173", AUTH_RATE_LIMIT_SECRET: secret })).toMatchObject({ secureCookies: false, cookieName: "sncs_staff" });
    expect(() => authConfig({ APP_ORIGIN: "http://sncs.example", IP_HASH_SECRET: secret })).toThrow(AuthConfigurationError);
  });

  it("takes an exact ALLOWED_ORIGINS list, preferring it over APP_ORIGIN", () => {
    const config = authConfig({ ALLOWED_ORIGINS: " https://sncs.example , https://sncs-git-sc95.vercel.app,https://sncs.example",
      APP_ORIGIN: "https://old.example", AUTH_RATE_LIMIT_SECRET: secret });
    expect(config.allowedOrigins).toEqual(["https://sncs.example", "https://sncs-git-sc95.vercel.app"]);
    expect(config.secureCookies).toBe(true);
    expect(authConfig({ ALLOWED_ORIGINS: "http://localhost:5173,http://127.0.0.1:4173", IP_HASH_SECRET: secret }).cookieName).toBe("sncs_staff");
  });

  it("rejects wildcards, paths, non-web schemes and mixing localhost http with https", () => {
    for (const value of ["https://*.vercel.app", "*", "https://sncs.example/", "https://sncs.example/app", "ftp://sncs.example",
      "https://sncs.example,http://localhost:5173", "https://sncs.example,http://sncs.example", "sncs.example", " , "]) {
      expect(() => authConfig({ ALLOWED_ORIGINS: value, IP_HASH_SECRET: secret }), value).toThrow(AuthConfigurationError);
    }
  });

  it("rejects missing origins, short secrets and out-of-range timeouts", () => {
    expect(() => authConfig({ IP_HASH_SECRET: secret })).toThrow(AuthConfigurationError);
    expect(() => authConfig({ APP_ORIGIN: "https://sncs.example/path", IP_HASH_SECRET: secret })).toThrow(AuthConfigurationError);
    expect(() => authConfig({ APP_ORIGIN: "https://sncs.example", IP_HASH_SECRET: "short" })).toThrow(AuthConfigurationError);
    expect(() => authConfig({ APP_ORIGIN: "https://sncs.example", IP_HASH_SECRET: secret, AUTH_SESSION_IDLE_MINUTES: "1" })).toThrow(AuthConfigurationError);
  });
});

describe("GET /api/auth/health", () => {
  it("is 200 when configured and 503 (logged, no details) when the auth configuration is invalid", async () => {
    expect((await request(createAuthApp(fakeAuth().deps)).get("/api/auth/health")).body).toMatchObject({ status: "ok", configured: true });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = createAuthApp(() => authConfig({ ALLOWED_ORIGINS: "https://*.vercel.app", IP_HASH_SECRET: secret }) as never);
    const res = await request(broken).get("/api/auth/health");
    expect([res.status, res.body.configured]).toEqual([503, false]);
    expect(JSON.stringify(res.body)).not.toMatch(/wildcard|vercel/i);
    expect(errors.mock.calls.flat().join(" ")).toMatch(/SC-95 STAFF SIGN-IN DISABLED: ALLOWED_ORIGINS/);
    errors.mockRestore();
  });
});
