/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261114
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261126
 */
// @vitest-environment jsdom
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import RegistrarApplicationsPanel from "./RegistrarApplicationsPanel.vue";

const client = vi.hoisted(() => ({ rpc: vi.fn(), auth: { getSession: vi.fn() } }));
vi.mock("@/lib/supabase", () => ({ getStaffSupabaseClient: () => client }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("searches enrollment applications through the Registrar RPC with every filter", async () => {
  client.rpc.mockResolvedValue({
    data: [{ reference_no: "SNCS-TEST01", first_name: "Test", surname: "Example", grade_level: "Grade 7", status: "pending", submitted_at: "2026-11-14T00:00:00Z" }],
    error: null,
  });
  const wrapper = mount(RegistrarApplicationsPanel);
  try {
    await flushPromises();
    expect(client.rpc).toHaveBeenCalledWith("search_registrar_applications", { p_query: null, p_status: null, p_from: null, p_to: null, p_offset: 0 });
    expect(wrapper.get("tbody").text()).toContain("SNCS-TEST01");
    await wrapper.get('input[type="search"]').setValue("example");
    await wrapper.get("form select").setValue("pending");
    const [from, to] = wrapper.findAll('input[type="date"]');
    await from.setValue("2026-11-01");
    await to.setValue("2026-11-30");
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(client.rpc).toHaveBeenLastCalledWith("search_registrar_applications", {
      p_query: "example", p_status: "pending", p_from: "2026-11-01", p_to: "2026-11-30", p_offset: 0,
    });
  } finally {
    wrapper.unmount();
  }
});

it("shows access denied when the session is not a Registrar", async () => {
  client.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "Registrar access required" } });
  const wrapper = mount(RegistrarApplicationsPanel);
  try {
    await flushPromises();
    expect(wrapper.text()).toContain("Access denied");
  } finally {
    wrapper.unmount();
  }
});

it("shows live status counts and filters the list when a status tile is chosen", async () => {
  const row = (status: string) => ({ reference_no: `SNCS-${status}`, first_name: "Test", surname: "Example", grade_level: "Grade 7", status, submitted_at: "2026-11-14T00:00:00Z" });
  client.rpc.mockImplementation(async (_name: string, args: { p_status: string | null }) => ({
    data: args.p_status === "pending" ? [row("pending"), row("pending"), row("pending")]
      : args.p_status === "for_review" ? [row("for_review")]
      : args.p_status ? [] : [row("pending"), row("for_review")],
    error: null,
  }));
  const wrapper = mount(RegistrarApplicationsPanel, { props: { staffName: "Ana Reyes" } });
  try {
    await flushPromises();
    expect(wrapper.get("h2").text()).toBe("3 new applications to review");
    expect(wrapper.text()).toContain("Ana");
    const tiles = wrapper.findAll(".tile");
    expect(tiles.map((tile) => tile.get(".tile-count").text())).toEqual(["3", "1", "0", "0"]);
    await tiles[1].trigger("click");
    await flushPromises();
    expect(client.rpc).toHaveBeenLastCalledWith("search_registrar_applications", {
      p_query: null, p_status: "for_review", p_from: null, p_to: null, p_offset: 0,
    });
    expect(tiles[1].attributes("aria-pressed")).toBe("true");
    await tiles[1].trigger("click");
    await flushPromises();
    expect(client.rpc).toHaveBeenLastCalledWith("search_registrar_applications", {
      p_query: null, p_status: null, p_from: null, p_to: null, p_offset: 0,
    });
  } finally {
    wrapper.unmount();
  }
});

it("shows 25+ when a status has more than one page of applications", async () => {
  const rows = Array.from({ length: 26 }, (_, index) => ({
    reference_no: `SNCS-${index}`, first_name: "Test", surname: "Example", grade_level: "Grade 7", status: "pending", submitted_at: "2026-11-14T00:00:00Z",
  }));
  client.rpc.mockImplementation(async (_name: string, args: { p_status: string | null }) => ({
    data: args.p_status === "pending" || !args.p_status ? rows : [], error: null,
  }));
  const wrapper = mount(RegistrarApplicationsPanel);
  try {
    await flushPromises();
    expect(wrapper.get("h2").text()).toBe("25+ new applications to review");
  } finally {
    wrapper.unmount();
  }
});
