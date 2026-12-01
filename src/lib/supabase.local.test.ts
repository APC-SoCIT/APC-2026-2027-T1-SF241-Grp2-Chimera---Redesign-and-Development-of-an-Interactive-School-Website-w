import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe("local Supabase acceptance configuration", () => {
  async function client(url: string, dev: boolean, key = "sb_publishable_test") {
    vi.stubEnv("DEV", dev);
    vi.stubEnv("VITE_SUPABASE_URL", url);
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", key);
    const { getPublicSupabaseClient } = await import("./supabase");
    return getPublicSupabaseClient();
  }
  it("accepts loopback only during development", async () => {
    expect(await client("http://127.0.0.1:54321", true)).toHaveProperty("auth");
  });
  it("rejects loopback in production", async () => {
    await expect(client("http://127.0.0.1:54321", false)).rejects.toThrow("configuration");
  });
  it.each(["http://192.168.1.1:54321", "http://127.0.0.1.evil.test:54321", "https://example.com"])("rejects an untrusted development host %s", async (url) => {
    await expect(client(url, true)).rejects.toThrow("configuration");
  });
  it("keeps hosted publishable-key configuration working", async () => {
    expect(await client("https://testproject.supabase.co", false)).toHaveProperty("auth");
  });
});
