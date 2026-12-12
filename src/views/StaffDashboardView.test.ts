/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261114
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261119
 * Modified by: Gian Mandac (portal bar test)
 * Modified Date: 20261119
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261120
 * Modified by: Gian Mandac (sign-out now lives in the side panel)
 * Modified Date: 20261124
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261212 (SC-95: backend session instead of Supabase Auth events)
 */
// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StaffRole, StaffSession } from "@/lib/staff-auth";
import StaffDashboardView from "./StaffDashboardView.vue";

const { getStaffSession, signOutStaff, replace, ended } = vi.hoisted(() => ({
  getStaffSession: vi.fn(), signOutStaff: vi.fn(), replace: vi.fn(), ended: new Set<() => void>(),
}));
vi.mock("@/lib/staff-auth", () => ({
  getStaffSession, signOutStaff,
  onStaffSessionEnded: (listener: () => void) => { ended.add(listener); return () => ended.delete(listener); },
}));
vi.mock("@/components/StaffAccountsPanel.vue", () => ({ default: {
  template: '<div data-testid="staff-list">Admin Private — admin-private@example.com</div>',
} }));
vi.mock("vue-router", () => ({ RouterLink: { template: "<a><slot /></a>" }, useRoute: () => ({ hash: "" }), useRouter: () => ({ replace }) }));
vi.mock("@/lib/cms/config", () => ({ cmsPreviewEnabled: true, cmsDatabaseEnabled: false }));

let dashboard: ReturnType<typeof mount>;

function session(access: StaffSession["access"], secondsUntilExpiry = 10, userId = access + "-id", fullName = "Ana Reyes"): StaffSession {
  return {
    access, expiresAt: new Date(Date.now() + secondsUntilExpiry * 1000).toISOString(),
    user: { id: userId, subject: userId, email: "ana@example.com", fullName, role: access === "password-change" ? "admin" : access, isProtectedAdmin: false },
  };
}
const endSession = () => { for (const listener of [...ended]) listener(); };
const recheck = () => document.dispatchEvent(new Event("visibilitychange"));
const panel = () => dashboard.find('[data-testid="staff-list"]');

function open(role: StaffRole = "admin", first: StaffSession | Promise<StaffSession | null> = session("admin")) {
  getStaffSession.mockReturnValueOnce(first instanceof Promise ? first : Promise.resolve(first));
  dashboard = mount(StaffDashboardView, { props: { heading: role + " dashboard", role } });
}

beforeEach(() => {
  vi.resetAllMocks();
  ended.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-14T00:00:00Z"));
});

afterEach(() => {
  dashboard?.unmount();
  vi.useRealTimers();
});

it("keeps protected records unmounted until initial access is verified", async () => {
  let complete!: (value: StaffSession) => void;
  open("admin", new Promise((resolve) => { complete = resolve; }));
  expect(panel().exists()).toBe(false);
  complete(session("admin"));
  await flushPromises();
  expect(panel().exists()).toBe(true);
  expect(getStaffSession).toHaveBeenCalledOnce();
});

it("leaves the open dashboard when a session expires and the backend no longer has it", async () => {
  open("admin", session("admin", 2));
  await flushPromises();
  getStaffSession.mockResolvedValue(null);
  await vi.advanceTimersByTimeAsync(2000);
  expect(replace).toHaveBeenCalledWith({ name: "login" });
  expect(panel().exists()).toBe(false);
});

it("keeps the dashboard open when activity extended the session and uses the new expiry", async () => {
  open("admin", session("admin", 2));
  await flushPromises();
  getStaffSession.mockResolvedValueOnce(session("admin", 3));
  await vi.advanceTimersByTimeAsync(2000);
  expect(replace).not.toHaveBeenCalled();
  expect(panel().exists()).toBe(true);
  getStaffSession.mockResolvedValueOnce(null);
  await vi.advanceTimersByTimeAsync(3000);
  expect(replace).toHaveBeenCalledWith({ name: "login" });
});

it("shows scheduling after verified Academic Coordinator access and removes it when the session ends", async () => {
  open("academic_coordinator", session("academic_coordinator", 10, "coordinator-id"));
  await flushPromises();
  expect(dashboard.find('iframe[title="Academic Coordinator scheduling workspace"]').exists()).toBe(true);
  getStaffSession.mockResolvedValue(null);
  await vi.advanceTimersByTimeAsync(10_000);
  await flushPromises();
  expect(dashboard.find("iframe").exists()).toBe(false);
});

it("leaves at once when any backend call reports the session ended (revoked, deactivated, signed out elsewhere)", async () => {
  open();
  await flushPromises();
  endSession();
  await nextTick();
  expect(panel().exists()).toBe(false);
  expect(replace).toHaveBeenCalledExactlyOnceWith({ name: "login" });
});

it("re-checks the session when the tab becomes visible and leaves if another tab signed out", async () => {
  open();
  await flushPromises();
  getStaffSession.mockResolvedValue(null);
  recheck();
  await flushPromises();
  expect(replace).toHaveBeenCalledWith({ name: "login" });
});

it("signs out the current session on the server and returns to login", async () => {
  open();
  await flushPromises();
  signOutStaff.mockResolvedValue(undefined);
  await dashboard.get(".portal-signout").trigger("click");
  await flushPromises();
  expect(signOutStaff).toHaveBeenCalledOnce();
  expect(replace).toHaveBeenCalledWith({ name: "login" });
});

// Account Switch Regression START
it("preserves the same Admin panel while access is rechecked", async () => {
  open();
  await flushPromises();
  const originalPanel = panel().element;
  let complete!: (value: StaffSession) => void;
  getStaffSession.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
  recheck();
  await nextTick();
  expect(panel().element).toBe(originalPanel);
  complete(session("admin", 20));
  await flushPromises();
  expect(panel().element).toBe(originalPanel);
  expect(replace).not.toHaveBeenCalled();
});

it("unmounts cached Admin records when the backend session now belongs to a Teacher", async () => {
  open();
  await flushPromises();
  expect(dashboard.text()).toContain("admin-private@example.com");
  getStaffSession.mockResolvedValue(session("teacher"));
  recheck();
  await flushPromises();
  expect(panel().exists()).toBe(false);
  expect(dashboard.text()).not.toContain("admin-private@example.com");
  expect(replace).toHaveBeenCalledWith({ name: "login" });
});

it("ignores an old access check that resolves after a newer one", async () => {
  open();
  await flushPromises();
  let complete!: (value: StaffSession) => void;
  getStaffSession.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
  recheck();
  getStaffSession.mockResolvedValueOnce(session("teacher"));
  recheck();
  await flushPromises();
  complete(session("admin"));
  await flushPromises();
  expect(panel().exists()).toBe(false);
  expect(replace).toHaveBeenCalledWith({ name: "login" });
});

it("recreates the panel when the session switches between two accounts with the same role", async () => {
  open();
  await flushPromises();
  const previousPanel = panel().element;
  getStaffSession.mockResolvedValueOnce(session("admin", 10, "other-admin-id"));
  recheck();
  await flushPromises();
  expect(panel().element).not.toBe(previousPanel);
  expect(replace).not.toHaveBeenCalled();
});

it.each(["denied", "unavailable"])("clears existing records when renewed access is %s", async (result) => {
  open();
  await flushPromises();
  expect(dashboard.text()).toContain("admin-private@example.com");
  if (result === "denied") getStaffSession.mockResolvedValue(session("teacher"));
  else getStaffSession.mockRejectedValue(new Error("Offline"));
  recheck();
  await flushPromises();
  expect(dashboard.text()).not.toContain("admin-private@example.com");
  expect(replace).toHaveBeenCalledWith({ name: "login" });
});

it("does not open protected records for an already-expired session answer", async () => {
  open("admin", session("admin", -1));
  await flushPromises();
  expect(panel().exists()).toBe(false);
  expect(replace).toHaveBeenCalledWith({ name: "login" });
});
// Account Switch Regression END

it("opens the Coordinator dashboard with its own role and no Admin account panel", async () => {
  open("academic_coordinator", session("academic_coordinator", 10, "coordinator-id"));
  await flushPromises();
  expect(dashboard.get("h1").text()).toBe("academic_coordinator dashboard");
  expect(panel().exists()).toBe(false);
  expect(dashboard.get(".portal-user-role").text()).toBe("Academic Coordinator");
  expect(replace).not.toHaveBeenCalled();
});

it("shows the SNCS seal and the signed-in staff member's name once access is verified", async () => {
  let complete!: (value: StaffSession) => void;
  open("admin", new Promise((resolve) => { complete = resolve; }));
  await nextTick();
  expect(dashboard.find("img").exists()).toBe(false);
  complete(session("admin", 60, "admin-id", "Ana Reyes"));
  await flushPromises();
  expect(dashboard.get("img").attributes("alt")).toContain("Sto. Niño Catholic School");
  expect(dashboard.text()).toContain("Ana Reyes");
  expect(dashboard.get(".portal-avatar").text()).toBe("AR");
});

it("gives only Admins the Website content entry to the content workspace", async () => {
  open();
  await flushPromises();
  expect(dashboard.get(".portal-content-card h2").text()).toBe("Website content");
  expect(dashboard.get(".portal-content-open").text()).toBe("Open content workspace");
  getStaffSession.mockResolvedValue(session("registrar"));
  await dashboard.setProps({ heading: "Registrar dashboard", role: "registrar" });
  await flushPromises();
  expect(dashboard.find(".portal-content-card").exists()).toBe(false);
});
