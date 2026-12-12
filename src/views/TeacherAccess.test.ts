/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261114
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261119
 * Modified by: Gian Mandac (sign-out now lives in the side panel)
 * Modified Date: 20261124
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261212 (SC-95: the production router, staff-auth and dashboard against a fake backend session)
 */
// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RouterView } from "vue-router";
import router from "@/router";

vi.mock("vue-router", async (importOriginal) => {
  const original = await importOriginal<typeof import("vue-router")>();
  return { ...original, createWebHistory: original.createMemoryHistory };
});

const teacherHeading = "Teacher dashboard";
let page: VueWrapper;
// What the backend session currently says: a role, a pending change, or signed out (null).
let backend: { access: string | null; secondsLeft: number; available: boolean };
const fetchMock = vi.fn<typeof fetch>();
const reply = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const fakeBackend = async (input: string | URL | Request) => {
  const url = String(input);
  if (!backend.available) return reply(503, { message: "down" });
  if (url === "/api/auth/logout") { backend.access = null; return reply(204); }
  if (backend.access === null || backend.secondsLeft <= 0) return reply(401, { message: "Sign in." });
  if (url === "/api/auth/session") {
    return reply(200, { access: backend.access, expiresAt: new Date(Date.now() + backend.secondsLeft * 1000).toISOString(),
      user: { id: "7", subject: "teacher-id", email: "t@example.com", fullName: "Tess Teacher", role: "teacher", isProtectedAdmin: false } });
  }
  if (url === "/api/portal/get_teacher_schedule") {
    return backend.access === "teacher" ? reply(200, { data: { entries: [] } }) : reply(403, { error: { code: "42501", message: "Teacher access required." } });
  }
  return reply(404, {});
};

async function openPortal() {
  await router.push("/teacher");
  await flushPromises();
}

function expectSignInPage() {
  expect(router.currentRoute.value.path).toBe("/login");
  expect(page.get("h1").text()).toBe("Welcome back.");
  expect(page.text()).not.toContain(teacherHeading);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-11-14T00:00:00Z"));
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  fetchMock.mockImplementation(fakeBackend);
  backend = { access: "teacher", secondsLeft: 10, available: true };
  await router.replace("/login");
  page = mount(RouterView, { global: { plugins: [router] } });
});

afterEach(() => {
  page.unmount();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Teacher Route Access Tests START
it.each(["admin", "registrar", "academic_coordinator", null])("blocks the Teacher dashboard for portal role %s", async (role) => {
  backend.access = role;
  await openPortal();
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/session", expect.objectContaining({ credentials: "same-origin" }));
  expectSignInPage();
});

it("sends a Teacher with a pending password change to the change screen", async () => {
  backend.access = "password-change";
  await openPortal();
  expect(router.currentRoute.value.path).toBe("/login/change-password");
});

it("blocks an expired session", async () => {
  backend.secondsLeft = 0;
  await openPortal();
  expectSignInPage();
});

it("blocks the Teacher dashboard if the session check fails", async () => {
  backend.available = false;
  await openPortal();
  expectSignInPage();
});
// Teacher Route Access Tests END

// Teacher Session Tests START
it("opens for a Teacher, signs out on the server and blocks a direct revisit", async () => {
  await openPortal();
  expect(page.get("h1").text()).toBe(teacherHeading);
  await page.get(".portal-signout").trigger("click");
  await flushPromises();
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/logout", expect.objectContaining({ method: "POST" }));
  expectSignInPage();
  await openPortal();
  expectSignInPage();
});

it("removes the open Teacher dashboard when the backend revokes the session (deactivation, other tab)", async () => {
  await openPortal();
  expect(page.get("h1").text()).toBe(teacherHeading);
  backend.access = null;
  document.dispatchEvent(new Event("visibilitychange"));
  await flushPromises();
  expectSignInPage();
});

it("keeps Teacher access while activity extends the session and removes it when it finally expires", async () => {
  await openPortal();
  expect(page.get("h1").text()).toBe(teacherHeading);
  backend.secondsLeft = 10; // the deadline re-check finds the session extended
  await vi.advanceTimersByTimeAsync(10_000);
  await flushPromises();
  expect(page.get("h1").text()).toBe(teacherHeading);
  backend.secondsLeft = 0;
  await vi.advanceTimersByTimeAsync(10_000);
  await flushPromises();
  expectSignInPage();
  await openPortal();
  expectSignInPage();
});
// Teacher Session Tests END
