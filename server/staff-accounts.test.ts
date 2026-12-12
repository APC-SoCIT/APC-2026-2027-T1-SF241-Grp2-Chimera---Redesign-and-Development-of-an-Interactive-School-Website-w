/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261114
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261212 (SC-95: the route now uses the backend session; full behaviour is covered
 * against the migrated schema in server/auth/express-auth.integration.test.ts)
 */
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createStaffAccountsApi } from "./staff-accounts";
import { fakeAuth, fakeSession, TEST_ORIGIN } from "./auth/test-support";

describe("POST /api/staff/accounts entry point", () => {
  const auth = fakeAuth({ sessions: { teacher: fakeSession("teacher") } });

  it("requires the staff session cookie; Supabase bearer tokens are ignored", async () => {
    const app = createStaffAccountsApi({}, auth.deps);
    const res = await request(app).post("/api/staff/accounts").set("Origin", TEST_ORIGIN)
      .set("Authorization", "Bearer old-supabase-token").send({ action: "deactivate", staffId: "2" });
    expect([res.status, res.body.message]).toEqual([401, "Sign in to manage staff accounts."]);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("refuses cross-site requests before reading the session", async () => {
    const app = createStaffAccountsApi({}, auth.deps);
    const res = await request(app).post("/api/staff/accounts").set("Origin", "https://evil.example")
      .set("Cookie", auth.cookie("teacher")).send({});
    expect(res.status).toBe(403);
  });

  it("answers 503 without details when the backend is not configured", async () => {
    const app = createStaffAccountsApi({});
    const res = await request(app).post("/api/staff/accounts").set("Origin", TEST_ORIGIN).send({});
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toMatch(/DATABASE_URL|ALLOWED_ORIGINS/);
  });

  it("serves only the accounts route, not the sign-in routes", async () => {
    const app = createStaffAccountsApi({}, auth.deps);
    expect((await request(app).post("/api/auth/login").set("Origin", TEST_ORIGIN).send({})).status).toBe(404);
  });
});
