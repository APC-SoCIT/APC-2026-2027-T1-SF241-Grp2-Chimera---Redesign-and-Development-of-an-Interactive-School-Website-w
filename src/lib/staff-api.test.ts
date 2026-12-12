/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const uploadToSignedUrl = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase", () => ({
  getPublicSupabaseClient: () => ({ storage: { from: () => ({ uploadToSignedUrl, getPublicUrl: (path: string) => ({ data: { publicUrl: "https://cdn.example/" + path } }) }) } }),
}));
const { onStaffSessionEnded, staffClient, staffRpc } = await import("./staff-api");

const fetchMock = vi.fn<typeof fetch>();
const reply = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
beforeEach(() => { fetchMock.mockReset(); uploadToSignedUrl.mockReset(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("staff portal API client", () => {
  it("calls allowlisted functions on the backend with the cookie, never a token", async () => {
    fetchMock.mockResolvedValue(reply(200, { data: [{ id: "1" }] }));
    await expect(staffRpc("list_staff_accounts", { p_offset: 0 })).resolves.toEqual({ data: [{ id: "1" }], error: null });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/portal/list_staff_accounts");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin", body: JSON.stringify({ p_offset: 0 }) });
    expect(JSON.stringify(init?.headers)).not.toMatch(/Authorization|apikey/i);
  });

  it("maps access failures to 42501, keeps SQL codes, and reports network errors", async () => {
    fetchMock.mockResolvedValueOnce(reply(403, { message: "Admin access required." }));
    expect((await staffRpc("cms_list_content")).error).toEqual({ code: "42501", message: "Admin access required." });
    fetchMock.mockResolvedValueOnce(reply(409, { error: { code: "23505", message: "That slug is already used." } }));
    expect((await staffRpc("cms_save_content", {})).error).toEqual({ code: "23505", message: "That slug is already used." });
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect((await staffRpc("cms_list_content")).error?.code).toBe("network");
  });

  it("tells open views the session ended on any 401", async () => {
    const ended = vi.fn();
    const stop = onStaffSessionEnded(ended);
    fetchMock.mockResolvedValue(reply(401, { message: "Sign in." }));
    expect((await staffRpc("get_teacher_schedule")).error?.code).toBe("42501");
    expect(ended).toHaveBeenCalledOnce();
    stop();
  });

  it("uploads through a server-signed URL and removes files through the backend", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { path: "uploads/a.pdf", token: "signed" })).mockResolvedValueOnce(reply(200, { removed: 1 }));
    uploadToSignedUrl.mockResolvedValue({ error: null });
    const bucket = staffClient().storage.from("resource-files");
    const file = new Blob(["%PDF"], { type: "application/pdf" });
    expect(await bucket.upload("uploads/a.pdf", file, { contentType: "application/pdf" })).toEqual({ error: null });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/portal/sign-upload");
    expect(uploadToSignedUrl).toHaveBeenCalledWith("uploads/a.pdf", "signed", file, { contentType: "application/pdf" });
    expect(await bucket.remove(["uploads/a.pdf"])).toEqual({ error: null });
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ bucket: "resource-files", paths: ["uploads/a.pdf"] });
  });

  it("does not upload when the backend refuses to sign", async () => {
    fetchMock.mockResolvedValue(reply(403, { error: { code: "42501", message: "Admin access required." } }));
    const result = await staffClient().storage.from("content-images").upload("2026/a.png", new Blob(), { contentType: "image/png" });
    expect(result.error).toMatchObject({ code: "42501" });
    expect(uploadToSignedUrl).not.toHaveBeenCalled();
  });
});
