/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261119
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261212 (SC-95: backend session instead of Supabase Auth events)
 */
// @vitest-environment jsdom
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StaffDashboardView from "./StaffDashboardView.vue";
import TeacherSchedulePanel from "@/components/TeacherSchedulePanel.vue";

const { client, replace, getStaffSession } = vi.hoisted(() => ({ client: { rpc: vi.fn() }, replace: vi.fn(), getStaffSession: vi.fn() }));
vi.mock("@/lib/staff-auth", () => ({ getStaffSession, signOutStaff: vi.fn(), onStaffSessionEnded: () => () => undefined }));
vi.mock("@/lib/staff-api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/staff-api")>()), staffClient: () => client }));
vi.mock("vue-router", () => ({ RouterLink: { template: "<a><slot /></a>" }, useRoute: () => ({ hash: "" }), useRouter: () => ({ replace }) }));

let dashboard: VueWrapper;
let currentRole: string;
let currentUser: string;
const account = { id: "2", full_name: "Test Teacher", email: "teacher@example.com", role: "teacher", account_status: "active" };

// The backend now reports this account; the dashboard re-checks when the tab becomes visible.
async function recheck(userId = currentUser) {
  currentUser = userId;
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  await flushPromises();
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  currentRole = "admin";
  currentUser = "admin-id";
  getStaffSession.mockImplementation(async () => ({
    access: currentRole, expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    user: { id: currentUser, subject: currentUser, email: "x@example.com", fullName: "Staff", role: currentRole, isProtectedAdmin: false },
  }));
  client.rpc.mockImplementation(async () => ({ data: [account], error: null }));
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
    ok: true, status: 200, json: async () => ({ temporaryPassword: "new-temporary-password" }),
  }));
  dashboard = mount(StaffDashboardView, { props: { heading: "Admin dashboard", role: "admin" } });
  await vi.advanceTimersByTimeAsync(0);
  await flushPromises();
});

afterEach(() => {
  dashboard.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Dashboard Work Preservation START
it("preserves unfinished forms and temporary passwords through a session re-check for the same Admin", async () => {
  const reset = dashboard.findAll("button").find(button => button.text() === "Reset password")!;
  await reset.trigger("click");
  const confirm = dashboard.findAll("button").find(button => button.text() === "Confirm")!;
  await confirm.trigger("click");
  await flushPromises();
  await dashboard.get('input[required]:not([type])').setValue("Unfinished Name");
  await dashboard.get('input[type="email"]').setValue("unfinished@example.com");
  await dashboard.get('input[type="password"]').setValue("unfinished-password");
  const originalForm = dashboard.get("form").element;
  expect(dashboard.get("code").text()).toBe("new-temporary-password");
  const listReads = client.rpc.mock.calls.filter(([name]) => name === "list_staff_accounts").length;

  await recheck();
  expect(dashboard.get("form").element).toBe(originalForm);
  expect(dashboard.get<HTMLInputElement>('input[required]:not([type])').element.value).toBe("Unfinished Name");
  expect(dashboard.get<HTMLInputElement>('input[type="email"]').element.value).toBe("unfinished@example.com");
  expect(dashboard.get<HTMLInputElement>('input[type="password"]').element.value).toBe("unfinished-password");
  expect(dashboard.get("code").text()).toBe("new-temporary-password");
  expect(client.rpc.mock.calls.filter(([name]) => name === "list_staff_accounts")).toHaveLength(listReads);
  expect(replace).not.toHaveBeenCalled();

  currentRole = "teacher";
  await recheck("teacher-id");
  await nextTick();
  expect(dashboard.find("form").exists()).toBe(false);
  expect(dashboard.text()).not.toContain("new-temporary-password");
  expect(replace).toHaveBeenCalledWith({ name: "login" });
});
// Dashboard Work Preservation END

// Summary Cards Across Accounts START
const statValues = () => dashboard.findAll(".portal-stat strong").map((value) => value.text());
async function switchAccount(userId: string) {
  await recheck(userId);
}

it("drops the previous Admin's staff counts when another Admin signs in and the list fails to load", async () => {
  expect(statValues()).toEqual(["1", "1", "0", "0"]);
  client.rpc.mockImplementation(async () => ({ data: null, error: { code: "unavailable", message: "offline" } }));
  await switchAccount("other-admin-id");
  expect(dashboard.find(".portal-stats").exists()).toBe(false);
});

it("drops the previous Teacher's schedule figures when another Teacher signs in and the schedule fails to load", async () => {
  dashboard.unmount();
  currentRole = "teacher";
  currentUser = "teacher-one";
  dashboard = mount(StaffDashboardView, { props: { heading: "Teacher dashboard", role: "teacher" } });
  await vi.advanceTimersByTimeAsync(0);
  await flushPromises();
  dashboard.findComponent(TeacherSchedulePanel).vm.$emit("loaded", { entries: [
    { day_of_week: 1, start_time: "08:00", end_time: "09:00", subject: "Math", section: "7-A", room: "101" },
  ] });
  await nextTick();
  expect(statValues()[0]).toBe("1");

  client.rpc.mockImplementation(async () => ({ data: null, error: { code: "unavailable", message: "offline" } }));
  await switchAccount("teacher-two");
  expect(dashboard.find(".portal-stats").exists()).toBe(false);
});
// Summary Cards Across Accounts END
