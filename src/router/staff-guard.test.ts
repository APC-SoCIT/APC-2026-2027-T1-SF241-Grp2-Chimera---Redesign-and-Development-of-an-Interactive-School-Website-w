/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95: the staff route guard asks the backend session (via getStaffPortalRole) and allows only
// the matching role; pending password changes go to the change screen; everything else to login.
import { beforeEach, describe, expect, it, vi } from "vitest";

const getStaffPortalRole = vi.hoisted(() => vi.fn());
vi.mock("@/lib/staff-auth", () => ({ getStaffPortalRole }));

const { default: router } = await import("./index");

const routes = {
  admin: ["/admin"], // /admin/content uses the same guard; it is only registered when the CMS preview is enabled
  registrar: ["/registrar"],
  teacher: ["/teacher"],
  academic_coordinator: ["/academic-coordinator"],
} as const;
const roles = Object.keys(routes) as (keyof typeof routes)[];

async function visit(path: string) {
  await router.push("/");
  await router.push(path);
  return router.currentRoute.value.name;
}

describe("staff route guard", () => {
  beforeEach(() => { getStaffPortalRole.mockReset(); });

  for (const role of roles) {
    it(role + ": opens its own dashboard and is sent to login from every other one", async () => {
      getStaffPortalRole.mockResolvedValue(role);
      for (const path of routes[role]) expect(await visit(path), path).toBe(router.resolve(path).name);
      for (const other of roles.filter((other) => other !== role)) {
        for (const path of routes[other]) expect(await visit(path), role + " -> " + path).toBe("login");
      }
      expect(await visit("/login/change-password")).toBe("login");
    });
  }

  it("sends a pending password change to the change screen only", async () => {
    getStaffPortalRole.mockResolvedValue("password-change");
    for (const path of ["/admin", "/registrar", "/teacher", "/academic-coordinator"]) expect(await visit(path)).toBe("password-change");
    expect(await visit("/login/change-password")).toBe("password-change");
  });

  it("fails closed when signed out or when the session check errors", async () => {
    getStaffPortalRole.mockResolvedValue(null);
    expect(await visit("/admin")).toBe("login");
    getStaffPortalRole.mockRejectedValue(new Error("network"));
    expect(await visit("/registrar")).toBe("login");
    expect(await visit("/about")).toBe("about"); // public pages never ask
  });
});
