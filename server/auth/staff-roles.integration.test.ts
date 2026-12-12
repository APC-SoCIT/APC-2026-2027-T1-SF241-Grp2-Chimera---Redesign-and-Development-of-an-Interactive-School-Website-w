/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95 role matrix on the fully migrated schema (0001 + 0002 cutover): every staff role signs in,
// reaches only its own portal actions (Express guard and the database's own has_live_staff_session()),
// logs out, loses access the moment it is deactivated, and goes through Admin reset -> forced change.
// Also covers the protected-Admin break-glass script.
import type { PGlite } from "@electric-sql/pglite";
import type { Request } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resetProtectedAdmin, BreakGlassError } from "../../scripts/break-glass/reset-protected-admin";
import { createSchedulerApi } from "../scheduler";
import { authConfig } from "./config";
import { createAuthApp, type AuthDeps } from "./index";
import { hashPassword } from "./passwords";
import type { StaffStorage } from "./storage";
import { createPgAuthStore } from "./store";
import { hashSessionToken } from "./tokens";
import { createSchemaDatabase, migration, pgliteQueryable, pgliteTransaction } from "./test-database";

const ORIGIN = "https://sncs.example";
const PREVIEW = "https://sncs-git-sc95.vercel.app";
type Role = "admin" | "protected" | "coordinator" | "registrar" | "teacher";
const people: Record<Role, { email: string; role: string; subject: string; password: string }> = {
  protected: { email: "owner@sncs.example", role: "admin", subject: "10000000-0000-4000-8000-000000000001", password: "owner-password-1" },
  admin: { email: "admin@sncs.example", role: "admin", subject: "10000000-0000-4000-8000-000000000002", password: "admin-password-1" },
  coordinator: { email: "coord@sncs.example", role: "academic_coordinator", subject: "10000000-0000-4000-8000-000000000003", password: "coord-password-1" },
  registrar: { email: "registrar@sncs.example", role: "registrar", subject: "10000000-0000-4000-8000-000000000004", password: "registrar-pass-1" },
  teacher: { email: "teacher@sncs.example", role: "teacher", subject: "10000000-0000-4000-8000-000000000005", password: "teacher-pass-01" },
};
const ROLES = Object.keys(people) as Role[];
const access: Record<Role, string> = { protected: "admin", admin: "admin", coordinator: "academic_coordinator", registrar: "registrar", teacher: "teacher" };
// One portal action per role, called with valid arguments.
const ownAction: Record<Role, [string, Record<string, unknown>]> = {
  protected: ["list_staff_accounts", { p_offset: 0 }],
  admin: ["cms_list_content", {}],
  coordinator: ["", {}], // scheduling goes through /api/scheduler
  registrar: ["search_registrar_applications", { p_offset: 0 }],
  teacher: ["get_teacher_schedule", {}],
};

describe("SC-95 role matrix on the migrated schema", () => {
  let db: PGlite;
  let app: ReturnType<typeof createAuthApp>;
  let scheduler: ReturnType<typeof createSchedulerApi>;
  const forwarded: string[] = [];
  const storage: StaffStorage = {
    signUpload: vi.fn(async (_bucket, path) => ({ path, token: "signed-upload-token" })),
    remove: vi.fn(async () => undefined),
  };
  const config = authConfig({ ALLOWED_ORIGINS: ORIGIN + "," + PREVIEW, AUTH_RATE_LIMIT_SECRET: "r".repeat(32) });
  let deps: AuthDeps;

  const cookieFrom = (res: request.Response) =>
    ([] as string[]).concat(res.headers["set-cookie"] ?? []).find(value => value.startsWith(config.cookieName + "="))?.split(";")[0] ?? "";
  let ip = 0;
  const login = (email: string, password: string, origin = ORIGIN) => request(app).post("/api/auth/login")
    .set("Origin", origin).set("X-Test-Ip", "198.51.100." + (++ip % 250)).send({ email, password });
  const signIn = async (role: Role) => {
    const res = await login(people[role].email, people[role].password);
    expect(res.status, role + " login").toBe(200);
    return cookieFrom(res);
  };
  const portal = (cookie: string, name: string, body: Record<string, unknown> = {}, origin = ORIGIN) =>
    request(app).post("/api/portal/" + name).set("Origin", origin).set("Cookie", cookie).send(body);
  const schedule = (cookie: string) => request(scheduler).get("/api/scheduler?path=/api/workspaces").set("Cookie", cookie);
  const accounts = (cookie: string, body: Record<string, unknown>) => request(app).post("/api/staff/accounts")
    .set("Origin", ORIGIN).set("Cookie", cookie).send(body);
  const staffId = async (role: Role) =>
    (await db.query<{ id: string }>("select id::text from public.users where auth_user_id = $1", [people[role].subject])).rows[0].id;
  const reach = async (role: Role, cookie: string) => {
    if (role === "coordinator") return (await schedule(cookie)).status;
    const [name, body] = ownAction[role];
    return (await portal(cookie, name, body)).status;
  };

  beforeAll(async () => {
    db = await createSchemaDatabase();
    await db.exec(migration("202612120001_sc95_express_auth.sql"));
    await db.exec(migration("202612120002_sc95_cutover_sessions.sql"));
    for (const role of ROLES) {
      const person = people[role];
      await db.query("insert into public.users (email, full_name, role, auth_user_id, password_hash, manage_staff_accounts, must_change_password) " +
        "values ($1, $2, $3, $4, $5, $3 = 'admin', false)", [person.email, role + " user", person.role, person.subject, await hashPassword(person.password)]);
    }
    await db.query("update public.users set is_protected_admin = true where auth_user_id = $1", [people.protected.subject]);
    deps = { config, store: createPgAuthStore(pgliteQueryable(db), pgliteTransaction(db)), storage: () => storage };
    const clientIp = (req: Request) => req.get("x-test-ip") ?? "198.51.100.1";
    app = createAuthApp(deps, { clientIp, staffAccounts: true, portal: true });
    scheduler = createSchedulerApi({ SCHEDULER_URL: "http://scheduler.internal", SCHEDULER_INTERNAL_SECRET: "s".repeat(40) }, deps,
      (async (url: string | URL | Request, init?: RequestInit) => {
        forwarded.push(String((init?.headers as Record<string, string> | undefined)?.["X-SNCS-Actor"] ?? ""));
        void url;
        return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
      }) as typeof fetch);
  }, 90_000);
  afterAll(async () => { await db?.close(); });

  it.each(ROLES)("%s: signs in, gets its own access and nothing else", async (role) => {
    const res = await login(people[role].email, people[role].password);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ access: access[role], user: { subject: people[role].subject, isProtectedAdmin: role === "protected" } });
    const cookie = cookieFrom(res);
    expect(await reach(role, cookie)).toBe(200);
    for (const other of ROLES.filter(other => access[other] !== access[role])) {
      expect(await reach(other, cookie), role + " -> " + other).toBe(403);
    }
    // Uploads are Admin-only and validated before a URL is signed.
    const upload = await portal(cookie, "sign-upload", { bucket: "resource-files", path: "uploads/handbook.pdf", contentType: "application/pdf" });
    expect(upload.status).toBe(access[role] === "admin" ? 200 : 403);
    if (role === "coordinator") expect(forwarded.at(-1)).toBe(people.coordinator.subject);
  });

  it.each(ROLES)("%s: logout revokes the session for every route", async (role) => {
    const cookie = await signIn(role);
    expect((await request(app).post("/api/auth/logout").set("Origin", ORIGIN).set("Cookie", cookie)).status).toBe(204);
    expect((await request(app).get("/api/auth/session").set("Cookie", cookie)).status).toBe(401);
    expect(await reach(role, cookie)).toBe(401);
  });

  it("checks the session in the database too: a revoked session id fails has_live_staff_session()", async () => {
    const cookie = await signIn("registrar");
    const { rows } = await db.query<{ id: string }>("select id::text from public.sessions where token_hash = $1",
      [hashSessionToken(cookie.split("=")[1])]);
    const live = (sessionId: string) => db.transaction(async tx => {
      await tx.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: people.registrar.subject, session_id: sessionId, role: "authenticated" }), people.registrar.subject]);
      return (await tx.query<{ live: boolean }>("select public.has_live_staff_session() as live")).rows[0].live;
    });
    expect(await live(rows[0].id)).toBe(true);
    expect(await live("00000000-0000-4000-8000-00000000dead")).toBe(false);
    await db.query("update public.sessions set revoked_at = now() where id = $1::uuid", [rows[0].id]);
    expect(await live(rows[0].id)).toBe(false);
    expect((await portal(cookie, "search_registrar_applications", {})).status).toBe(401);
  });

  it("portal routes require a JSON body (415) and never run the function otherwise", async () => {
    const admin = await signIn("admin");
    const res = await request(app).post("/api/portal/list_staff_accounts").set("Origin", ORIGIN).set("Cookie", admin).type("text/plain").send("{}");
    expect(res.status).toBe(415);
    expect((await request(app).post("/api/portal/sign-upload").set("Origin", ORIGIN).set("Cookie", admin).type("text/plain").send("{}")).status).toBe(415);
    expect((await request(app).post("/api/portal/remove-files").set("Origin", ORIGIN).set("Cookie", admin).type("form").send("a=b")).status).toBe(415);
  });

  it("shows only our own SQL messages: raw Postgres text becomes a fixed generic message", async () => {
    const admin = await signIn("admin");
    // Our own raise (capitalised school message) is passed through.
    const own = await portal(admin, "cms_delete", { p_kind: "nonsense", p_id: 1 });
    expect([own.status, own.body.error.code, own.body.error.message]).toEqual([400, "22023", "Unknown item kind"]);
    // Raw Postgres error (invalid input syntax for type bigint) must not leak.
    const raw = await portal(admin, "assign_staff_role", { p_staff_id: "abc", p_role: "teacher" });
    expect(raw.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(raw.body)).not.toMatch(/invalid input syntax|bigint|out of range|constraint|violates|permission denied|relation/i);
    expect(raw.body.error.message).toMatch(/^[A-Z]/);
  });

  it("validates portal input and maps SQL errors without leaking details", async () => {
    const admin = await signIn("admin");
    expect((await portal(admin, "list_staff_accounts", { p_offset: "abc" })).status).toBe(422);
    expect((await portal(admin, "list_staff_accounts", { p_unknown: 1 })).status).toBe(422);
    expect((await portal(admin, "record_status_email", {})).status).toBe(404); // server-only
    expect((await portal(admin, "pg_sleep", {})).status).toBe(404);
    expect((await portal(admin, "cms_list_content", {}, "https://evil.example")).status).toBe(403);
    expect((await portal(admin, "cms_list_content", {}, PREVIEW)).status).toBe(200); // listed preview origin
    const bad = await portal(admin, "sign-upload", { bucket: "resource-files", path: "../secrets.pdf", contentType: "application/pdf" });
    expect(bad.status).toBe(422);
    expect((await portal(admin, "remove-files", { bucket: "content-images", paths: ["2026/photo.png"] })).body).toEqual({ removed: 1 });
    // A real SQL guard error: the browser sees the code and our own message only.
    const denied = await portal(admin, "cms_delete", { p_kind: "content", p_id: 999999 });
    expect(denied.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(denied.body)).not.toMatch(/stack|at Object|pglite/i);
  });

  it.each(["admin", "coordinator", "registrar", "teacher"] as Role[])("%s: deactivation revokes access immediately", async (role) => {
    const manager = await signIn("protected");
    const cookie = await signIn(role);
    expect(await reach(role, cookie)).toBe(200);
    const off = await accounts(manager, { action: "deactivate", staffId: await staffId(role) });
    expect(off.status).toBe(200);
    expect(await reach(role, cookie)).toBe(401);
    expect((await login(people[role].email, people[role].password)).status).toBe(401);
    // Re-activate for the next tests (no API for this yet; done in SQL like an operator would).
    await db.query("update public.users set account_status = 'active' where auth_user_id = $1", [people[role].subject]);
  });

  it("protected Admin cannot be deactivated or reset through the API, even by another Admin", async () => {
    const admin = await signIn("admin");
    for (const action of ["deactivate", "reset-password"]) {
      expect((await accounts(admin, { action, staffId: await staffId("protected") })).status).toBe(403);
    }
    expect((await signIn("protected")).length).toBeGreaterThan(0);
  });

  it.each(["admin", "coordinator", "registrar", "teacher"] as Role[])("%s: Admin reset forces a password change before any access", async (role) => {
    const manager = await signIn("protected");
    const reset = await accounts(manager, { action: "reset-password", staffId: await staffId(role) });
    expect(reset.status).toBe(200);
    const temp = await login(people[role].email, reset.body.temporaryPassword as string);
    expect(temp.body.access).toBe("password-change");
    const tempCookie = cookieFrom(temp);
    expect(await reach(role, tempCookie)).toBe(403);
    const password = role + "-renewed-pass";
    const done = await request(app).post("/api/auth/password").set("Origin", ORIGIN).set("Cookie", tempCookie)
      .send({ temporaryPassword: reset.body.temporaryPassword, password });
    expect([done.status, done.body.access]).toEqual([200, access[role]]);
    people[role].password = password;
    expect(await reach(role, cookieFrom(done))).toBe(200);
  });

  it("break-glass: resets the protected Admin, revokes sessions, forces a change, audits the operator", async () => {
    const before = await signIn("protected");
    const result = await resetProtectedAdmin(pgliteTransaction(db), { email: " Owner@SNCS.example ", operator: "Dos Operator" });
    expect(result.sessionsRevoked).toBeGreaterThan(0);
    expect((await request(app).get("/api/auth/session").set("Cookie", before)).status).toBe(401);
    const temp = await login(people.protected.email, result.temporaryPassword);
    expect(temp.body).toMatchObject({ access: "password-change", user: { isProtectedAdmin: true } });
    const done = await request(app).post("/api/auth/password").set("Origin", ORIGIN).set("Cookie", cookieFrom(temp))
      .send({ temporaryPassword: result.temporaryPassword, password: "owner-renewed-pass" });
    expect([done.status, done.body.access]).toEqual([200, "admin"]);
    const audit = await db.query<{ operator: string }>("select new_value->>'operator' as operator from public.audit_logs where action = 'account.break_glass_reset'");
    expect(audit.rows).toEqual([{ operator: "Dos Operator" }]);
    // Without the break-glass setting the database still refuses to force a change on the protected Admin.
    await expect(db.query("update public.users set must_change_password = true where auth_user_id = $1", [people.protected.subject]))
      .rejects.toBeTruthy();
  });

  it("break-glass refuses non-protected accounts and unknown emails", async () => {
    await expect(resetProtectedAdmin(pgliteTransaction(db), { email: people.admin.email, operator: "Dos" })).rejects.toBeInstanceOf(BreakGlassError);
    await expect(resetProtectedAdmin(pgliteTransaction(db), { email: "nobody@sncs.example", operator: "Dos" })).rejects.toBeInstanceOf(BreakGlassError);
    await expect(resetProtectedAdmin(pgliteTransaction(db), { email: people.protected.email, operator: " " })).rejects.toBeInstanceOf(BreakGlassError);
  });
});
