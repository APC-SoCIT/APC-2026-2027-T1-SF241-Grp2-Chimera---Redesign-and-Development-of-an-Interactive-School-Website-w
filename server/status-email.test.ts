/*
 * Author: Gian Mandac
 * Created Date: 20261127
 * Modified by: Jan Sultan (Date: 20261212): SC-95, Registrar session cookie instead of a bearer token.
 */
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { requirementsFor } from "../supabase/functions/_shared/requirements.js";
import { buildStatusEmail, createStatusEmailApi, type SendMail } from "./status-email.js";
import { fakeAuth, fakeSession, TEST_ORIGIN } from "./auth/test-support.js";

const env = {
  GMAIL_USER: "sncs.test@gmail.com",
  GMAIL_APP_PASSWORD: "test-app-password",
};
const application = {
  reference_no: "SNCS-TEST01", status: "incomplete", email: "applicant@yahoo.com", first_name: "Test", surname: "Example",
  registrar_remarks: "Bring the <original> report card", department: "jhs", applicant_type: "new", grade_level: "Grade 7",
  religion: "Catholic", last_school_name: "Example School", requirement_checks: { "psa-birth-certificate": true },
};

const registrar = fakeSession("registrar");
function setup(call: (name: string) => Promise<unknown>, send = vi.fn<SendMail>(async () => ({}))) {
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => { void args; return call(name); });
  const auth = fakeAuth({ sessions: { registrar, teacher: fakeSession("teacher") }, call: (name, args) => rpc(name, args) });
  const app = createStatusEmailApi(env as NodeJS.ProcessEnv, auth.deps, () => send);
  const post = (label = "registrar") => request(app).post("/api/staff/status-email").set("Origin", TEST_ORIGIN).set("Cookie", auth.cookie(label));
  return { app, rpc, send, post, auth };
}
const readApplication = async (name: string) => name === "get_registrar_application" ? application : null;

describe("status email through Gmail", () => {
  it("sends to the applicant's own address with the onsite checklist, then audits it", async () => {
    const { rpc, send, post } = setup(readApplication);
    const res = await post().send({ reference_no: "SNCS-TEST01" });
    expect(res.status).toBe(200);
    // The database call runs as the Registrar's own session.
    expect(rpc).toHaveBeenCalledWith("get_registrar_application", { p_reference: "SNCS-TEST01" });
    const message = send.mock.calls[0][0];
    expect(message.to).toBe("applicant@yahoo.com");
    expect(message.from).toContain("sncs.test@gmail.com");
    expect(message.replyTo).toBe("officeoftheregistrar@sncstaguig.edu.ph");
    expect(message.text).toContain("bring the documents below to the Registrar's Office for onsite verification");
    expect(message.text).toContain("Report card with LRN");
    expect(message.text).toContain("Monday to Friday");
    expect(message.html).toContain("&lt;original&gt;");
    expect(rpc).toHaveBeenCalledWith("record_status_email", { p_reference: "SNCS-TEST01", p_status: "incomplete", p_sent: true });
  });

  it("ignores any recipient sent by the browser", async () => {
    const { send, post } = setup(readApplication);
    await post().send({ reference_no: "SNCS-TEST01", to: "someone-else@example.com" });
    expect(send.mock.calls[0][0].to).toBe("applicant@yahoo.com");
  });

  it("requires a signed-in Registrar from the school website", async () => {
    const { app, send, post, rpc, auth } = setup(async () => { throw Object.assign(new Error("Registrar access required"), { code: "42501" }); });
    expect((await request(app).post("/api/staff/status-email").set("Origin", TEST_ORIGIN).send({ reference_no: "SNCS-TEST01" })).status).toBe(401);
    expect((await request(app).post("/api/staff/status-email").set("Authorization", "Bearer old-token").send({ reference_no: "SNCS-TEST01" })).status).toBe(401);
    expect((await post("teacher").send({ reference_no: "SNCS-TEST01" })).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
    expect((await request(app).post("/api/staff/status-email").set("Cookie", auth.cookie("registrar")).set("Origin", "https://evil.example")
      .send({ reference_no: "SNCS-TEST01" })).status).toBe(403);
    // The database's own Registrar check still applies (second layer).
    expect((await post().send({ reference_no: "SNCS-TEST01" })).status).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });

  it("rejects an invalid reference and reports missing Gmail settings", async () => {
    const { post, auth } = setup(readApplication);
    expect((await post().send({ reference_no: "bad ref" })).status).toBe(400);
    const unconfigured = createStatusEmailApi({ ...env, GMAIL_APP_PASSWORD: "" } as NodeJS.ProcessEnv, auth.deps);
    expect((await request(unconfigured).post("/api/staff/status-email").set("Origin", TEST_ORIGIN).set("Cookie", auth.cookie("registrar"))
      .send({ reference_no: "SNCS-TEST01" })).status).toBe(503);
  });

  it("audits a failed send and tells the Registrar", async () => {
    const failing = vi.fn<SendMail>(async () => { throw new Error("Gmail rejected the login"); });
    const { rpc, post } = setup(readApplication, failing);
    const res = await post().send({ reference_no: "SNCS-TEST01" });
    expect(res.status).toBe(502);
    expect(rpc).toHaveBeenCalledWith("record_status_email", { p_reference: "SNCS-TEST01", p_status: "incomplete", p_sent: false });
  });

  it("tells a complete applicant that nothing else is needed", () => {
    const allReceived = Object.fromEntries(requirementsFor(application).map((item) => [item.key, true]));
    const { text } = buildStatusEmail({ ...application, status: "complete", requirement_checks: allReceived });
    expect(text).toContain("All required documents have been received");
  });
});
