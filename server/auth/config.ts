/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95 auth settings. ALLOWED_ORIGINS is an exact-match list (no wildcards): production,
// the demo URL and any Vercel preview must each be listed. Cookie security follows the list:
// all https => Secure __Host- cookie; plain http is only accepted when every origin is localhost.
export class AuthConfigurationError extends Error {}

export type AuthConfig = {
  allowedOrigins: readonly string[];
  secureCookies: boolean;
  cookieName: string;
  idleTimeoutMs: number;
  absoluteTimeoutMs: number;
  rateLimitSecret: string;
};

function minutes(value: string | undefined, fallback: number, min: number, max: number) {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new AuthConfigurationError("Invalid session timeout setting");
  return parsed;
}

const isLocal = (url: URL) => url.hostname === "localhost" || url.hostname === "127.0.0.1";

export function parseAllowedOrigins(value: string | undefined): string[] {
  const entries = (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  if (!entries.length) throw new AuthConfigurationError("ALLOWED_ORIGINS must list at least one website origin");
  const origins = entries.map((entry) => {
    if (entry.includes("*")) throw new AuthConfigurationError("ALLOWED_ORIGINS cannot contain wildcards");
    let url: URL;
    try { url = new URL(entry); } catch { throw new AuthConfigurationError("ALLOWED_ORIGINS entries must be complete origins"); }
    if (url.origin !== entry || !["https:", "http:"].includes(url.protocol)) {
      throw new AuthConfigurationError("ALLOWED_ORIGINS entries must contain only the scheme, host and optional port");
    }
    return url;
  });
  const insecure = origins.filter((url) => url.protocol === "http:");
  if (insecure.some((url) => !isLocal(url))) throw new AuthConfigurationError("ALLOWED_ORIGINS must use https outside localhost");
  if (insecure.length && insecure.length !== origins.length) {
    throw new AuthConfigurationError("ALLOWED_ORIGINS cannot mix localhost http with https origins");
  }
  return [...new Set(origins.map((url) => url.origin))];
}

export function authConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  // APP_ORIGIN is accepted as a one-entry list so existing local setups keep working.
  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS || env.APP_ORIGIN);
  // A dedicated secret is preferred; IP_HASH_SECRET is already required for enrollment rate limits.
  const rateLimitSecret = env.AUTH_RATE_LIMIT_SECRET || env.IP_HASH_SECRET || "";
  if (rateLimitSecret.length < 32) throw new AuthConfigurationError("AUTH_RATE_LIMIT_SECRET or IP_HASH_SECRET must have at least 32 characters");
  const secureCookies = allowedOrigins.every((origin) => origin.startsWith("https:"));
  return {
    allowedOrigins,
    secureCookies,
    // __Host- forces Secure, Path=/ and no Domain, so subdomains cannot set or read it.
    cookieName: secureCookies ? "__Host-sncs_staff" : "sncs_staff",
    idleTimeoutMs: minutes(env.AUTH_SESSION_IDLE_MINUTES, 120, 5, 24 * 60) * 60_000,
    absoluteTimeoutMs: minutes(env.AUTH_SESSION_ABSOLUTE_MINUTES, 12 * 60, 15, 7 * 24 * 60) * 60_000,
    rateLimitSecret,
  };
}
