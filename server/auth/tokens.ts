/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// Opaque session tokens: 256 random bits in the cookie, only the SHA-256 digest in the database.
// A database leak therefore exposes no usable session. Node's crypto module; no custom crypto.
import { createHash, createHmac, randomBytes } from "node:crypto";

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isWellFormedToken(token: unknown): token is string {
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
}

// Rate-limit keys are keyed digests so the table never stores a raw IP address or email.
export function rateLimitKey(secret: string, ...parts: string[]): string {
  return createHmac("sha256", secret).update(parts.join("\u0000"), "utf8").digest("base64url");
}
