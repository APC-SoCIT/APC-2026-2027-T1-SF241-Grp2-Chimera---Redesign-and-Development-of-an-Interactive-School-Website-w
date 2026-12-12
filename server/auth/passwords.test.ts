/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { hashPassword, isAcceptablePassword, verifyPassword } from "./passwords";
import { hashSessionToken, isWellFormedToken, newSessionToken, rateLimitKey } from "./tokens";

describe("SC-95 password hashing", () => {
  it("hashes new passwords with argon2id and verifies them without a rehash", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    await expect(verifyPassword(hash, "correct horse battery")).resolves.toEqual({ ok: true, needsRehash: false });
    await expect(verifyPassword(hash, "wrong horse battery")).resolves.toEqual({ ok: false, needsRehash: false });
  });

  it("accepts Supabase Auth bcrypt hashes ($2a$/$2b$) and asks for an argon2id rehash", async () => {
    for (const prefix of ["$2a$", "$2b$"]) {
      const hash = bcrypt.hashSync("supabase-era-password", 10).replace(/^\$2[aby]\$/, prefix);
      await expect(verifyPassword(hash, "supabase-era-password")).resolves.toEqual({ ok: true, needsRehash: true });
      await expect(verifyPassword(hash, "supabase-era-passwordX")).resolves.toEqual({ ok: false, needsRehash: false });
    }
  });

  it("never treats bcrypt's 72-byte truncation as a match", async () => {
    const base = "a".repeat(72);
    const hash = bcrypt.hashSync(base, 4);
    await expect(verifyPassword(hash, base + "extra")).resolves.toEqual({ ok: false, needsRehash: false });
  });

  it("rejects missing, unknown and oversized inputs", async () => {
    await expect(verifyPassword(null, "anything at all")).resolves.toEqual({ ok: false, needsRehash: false });
    await expect(verifyPassword("plaintext-password", "plaintext-password")).resolves.toEqual({ ok: false, needsRehash: false });
    await expect(verifyPassword(await hashPassword("x".repeat(20)), "x".repeat(2000))).resolves.toEqual({ ok: false, needsRehash: false });
  });

  it("keeps the 12-character / 72-byte rule from the Supabase era", () => {
    expect(isAcceptablePassword("short")).toBe(false);
    expect(isAcceptablePassword("twelve chars")).toBe(true);
    expect(isAcceptablePassword("ñ".repeat(37))).toBe(false); // 74 bytes
    expect(isAcceptablePassword(123456789012)).toBe(false);
  });
});

describe("SC-95 session tokens", () => {
  it("creates 256-bit URL-safe tokens and stores only their digest", () => {
    const token = newSessionToken();
    expect(isWellFormedToken(token)).toBe(true);
    expect(newSessionToken()).not.toBe(token);
    expect(hashSessionToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token)).not.toContain(token);
    expect(isWellFormedToken("abc")).toBe(false);
  });

  it("derives rate-limit keys that do not reveal the address or email", () => {
    const secret = "s".repeat(32);
    const key = rateLimitKey(secret, "login-ip", "203.0.113.7");
    expect(key).not.toContain("203.0.113.7");
    expect(rateLimitKey(secret, "login-ip", "203.0.113.7")).toBe(key);
    expect(rateLimitKey("t".repeat(32), "login-ip", "203.0.113.7")).not.toBe(key);
  });
});
