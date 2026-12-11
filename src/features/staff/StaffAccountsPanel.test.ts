/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261114
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261126
 */
// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import StaffAccountsPanel from "./StaffAccountsPanel.vue";

const client = vi.hoisted(() => ({ rpc: vi.fn(), auth: { getSession: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({ getStaffSupabaseClient: () => client }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it.each(["registrar", "academic_coordinator"])("creates a %s account and displays it after reloading the list", async (role) => {
  client.rpc.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({
    data: [{ id: "1", full_name: "Registrar Example", email: "registrar@example.com", role, account_status: "active" }],
    error: null,
  });
  client.auth.getSession.mockResolvedValue({ data: { session: { access_token: "test-token" } }, error: null });
  const request = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", request);
  const wrapper = mount(StaffAccountsPanel);
  try {
    await flushPromises();
    await wrapper.get('input[required]:not([type])').setValue("Registrar Example");
    await wrapper.get('input[type="email"]').setValue("registrar@example.com");
    await wrapper.get('input[type="password"]').setValue("test-password");
    await wrapper.get("form select").setValue(role);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(request).toHaveBeenCalledWith("/api/staff/accounts", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({ Authorization: "Bearer test-token" }),
      body: expect.stringContaining(`"role":"${role}"`),
    }));
    expect(wrapper.get("tbody").text()).toContain("Registrar Example");
    expect(wrapper.get<HTMLInputElement>('input[type="password"]').element.value).toBe("");
  } finally {
    wrapper.unmount();
  }
});

it("submits an Academic Coordinator role assignment for an existing account", async () => {
  const account = { id: "2", full_name: "Coordinator Example", email: "coordinator@example.com", role: "teacher", account_status: "active" };
  client.rpc.mockResolvedValue({ data: [account], error: null });
  const wrapper = mount(StaffAccountsPanel);
  try {
    await flushPromises();
    await wrapper.get("tbody button").trigger("click");
    await wrapper.get('select[aria-label="Role for Coordinator Example"]').setValue("academic_coordinator");
    await wrapper.get("tbody button").trigger("click");
    await flushPromises();
    expect(client.rpc).toHaveBeenCalledWith("assign_staff_role", { p_staff_id: "2", p_role: "academic_coordinator" });
  } finally {
    wrapper.unmount();
  }
});

it("labels the protected Admin and disables deactivation, role changes and resets without disabling normal staff actions", async () => {
  client.rpc.mockResolvedValue({ data: [
    { id: "1", full_name: "School Owner", role: "admin", email: "owner@example.com", account_status: "active", is_protected_admin: true },
    { id: "2", full_name: "Teacher", role: "teacher", email: "teacher@example.com", account_status: "active", is_protected_admin: false },
  ], error: null });
  const fetchRequest = vi.fn();
  vi.stubGlobal("fetch", fetchRequest);
  const wrapper = mount(StaffAccountsPanel);
  try {
    await flushPromises();
    const [protectedRow, ordinaryRow] = wrapper.findAll("tbody tr");
    expect(protectedRow.text()).toContain("Protected top-level Admin");
    const protectedButtons = protectedRow.findAll("button");
    expect(protectedButtons.find(button => button.text() === "Change role")!.element.disabled).toBe(true);
    const deactivate = protectedButtons.find(button => button.text() === "Deactivate")!;
    expect(deactivate.element.disabled).toBe(true);
    await deactivate.trigger("click");
    expect(protectedRow.text()).not.toContain("Confirm deactivation");
    expect(fetchRequest).not.toHaveBeenCalled();
    const reset = protectedButtons.find(button => button.text() === "Reset password")!;
    expect(reset.element.disabled).toBe(true);
    expect(reset.attributes("title")).toContain("trusted operator");
    await reset.trigger("click");
    expect(protectedRow.text()).not.toContain("Confirm password reset");
    expect(fetchRequest).not.toHaveBeenCalled();
    expect(ordinaryRow.findAll("button").every(button => !button.element.disabled)).toBe(true);
  } finally {
    wrapper.unmount();
  }
});
