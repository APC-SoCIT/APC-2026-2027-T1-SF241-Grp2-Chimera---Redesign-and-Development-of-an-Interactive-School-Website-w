/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { describeFailure } from "./index";
import { functionErrorResponse } from "./staff-functions";
import { createSchemaDatabase, migration } from "./test-database";

const pgError = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("SQL error mapping", () => {
  it("passes through only messages raised by our own SQL", () => {
    expect(functionErrorResponse(pgError("42501", "Admin access required"))?.body).toEqual({ code: "42501", message: "Admin access required" });
    expect(functionErrorResponse(pgError("22023", "Unknown status"))?.status).toBe(400);
    expect(functionErrorResponse(pgError("P0002", "Application not found"))?.status).toBe(404);
  });
  it.each([
    ["22P02", 'invalid input syntax for type bigint: "abc"'],
    ["23505", 'duplicate key value violates unique constraint "content_slug_key"'],
    ["23514", 'new row for relation "users" violates check constraint "users_role_check"'],
    ["42501", "permission denied for table users"],
    ["22023", "invalid value for parameter foo"],
    ["P0001", "Some raised text that must not be trusted"],
    ["22007", "invalid input syntax for type timestamp"],
  ])("maps %s to fixed text, not %s", (code, message) => {
    const mapped = functionErrorResponse(pgError(code, message))!;
    expect(mapped.body.code).toBe(code);
    expect(mapped.body.message).not.toBe(message);
    expect(mapped.body.message).toMatch(/^[A-Z][^"]*\.$/);
  });
  it("ignores unknown errors so they become a logged 5xx", () => {
    expect(functionErrorResponse(pgError("08006", "connection failure"))).toBeNull();
    expect(functionErrorResponse(new Error("boom"))).toBeNull();
  });
  it("every message our migrations raise is capitalised, so it is recognised as our own", () => {
    const dir = new URL("../../supabase/migrations/", import.meta.url);
    const messages = readdirSync(dir).flatMap((name) => [...readFileSync(new URL(name, dir), "utf8").matchAll(/using message = '((?:[^']|'')+)'/g)].map((m) => m[1]));
    expect(messages.length).toBeGreaterThan(20);
    for (const message of messages) expect(message, message).toMatch(/^[A-Z]/);
  });
});

describe("error logging", () => {
  it("reports class and code only, never the message", () => {
    expect(describeFailure(pgError("28P01", "password authentication failed for user postgres"))).toBe("Error code=28P01");
    expect(describeFailure(Object.assign(new TypeError("secret value abc"), { code: "ECONNREFUSED" }))).toBe("TypeError code=ECONNREFUSED");
    expect(describeFailure("plain string with secret")).toBe("string");
    expect(describeFailure(pgError("bad code with spaces!", "x"))).toBe("Error");
  });
});

describe("cutover rollback", () => {
  it("can be run twice (drop trigger if exists before each create)", async () => {
    const db = await createSchemaDatabase();
    // Supabase's auth.users has raw_app_meta_data; the stub already has it. The functions the triggers call come from earlier migrations.
    await db.exec(migration("202612120001_sc95_express_auth.sql"));
    await db.exec(migration("202612120002_sc95_cutover_sessions.sql"));
    const rollback = readFileSync(new URL("../../supabase/rollback/202612120002_sc95_cutover_sessions_rollback.sql", import.meta.url), "utf8");
    await db.exec(rollback);
    await db.exec(rollback);
    const { rows } = await db.query<{ tgname: string }>("select tgname from pg_trigger where tgname like 'chimera_%' and tgrelid = 'auth.users'::regclass order by 1");
    expect(rows.map((row) => row.tgname)).toEqual(["chimera_link_provisioned_staff", "chimera_sync_staff_auth_action"]);
    await db.close();
  }, 60_000);
});
