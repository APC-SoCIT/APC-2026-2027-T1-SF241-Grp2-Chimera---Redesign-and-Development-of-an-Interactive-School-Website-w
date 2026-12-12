/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95 staff sessions: cookie handling, CSRF origin check, session loading and role guards.
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { parse } from "cookie";
import type { AuthConfig } from "./config.js";
import type { AuthStore, StaffSession } from "./store.js";
import { hashSessionToken, isWellFormedToken, newSessionToken } from "./tokens.js";
import type { StaffAccess, StaffRole } from "./types.js";

const TOUCH_INTERVAL_MS = 60_000;

export function readSessionToken(req: Request, config: AuthConfig): string | null {
  const header = req.get("cookie");
  if (!header) return null;
  const token = parse(header)[config.cookieName];
  return isWellFormedToken(token) ? token : null;
}

export function setSessionCookie(res: Response, config: AuthConfig, token: string, expiresAt: Date) {
  res.cookie(config.cookieName, token, {
    httpOnly: true, secure: config.secureCookies, sameSite: "lax", path: "/", expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response, config: AuthConfig) {
  res.clearCookie(config.cookieName, { httpOnly: true, secure: config.secureCookies, sameSite: "lax", path: "/" });
}

export async function issueSession(store: AuthStore, config: AuthConfig, res: Response, userId: string, userAgent?: string) {
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + config.absoluteTimeoutMs);
  await store.createSession({ userId, tokenHash: hashSessionToken(token), expiresAt, userAgent });
  setSessionCookie(res, config, token, expiresAt);
  return { token, expiresAt };
}

export function accessFor(session: Pick<StaffSession, "mustChangePassword" | "role">): StaffAccess {
  return session.mustChangePassword ? "password-change" : session.role;
}

// When the browser must treat the session as over: the earlier of idle and absolute expiry.
export function sessionExpiry(session: Pick<StaffSession, "expiresAt" | "lastSeenAt">, config: AuthConfig) {
  return new Date(Math.min(session.expiresAt.getTime(), session.lastSeenAt.getTime() + config.idleTimeoutMs));
}

export function describeSession(session: StaffSession, config: AuthConfig) {
  return {
    access: accessFor(session),
    expiresAt: sessionExpiry(session, config).toISOString(),
    user: {
      id: session.userId, subject: session.subject, email: session.email, fullName: session.fullName,
      role: session.role, isProtectedAdmin: session.isProtectedAdmin,
    },
  };
}

export async function loadSession(store: AuthStore, config: AuthConfig, req: Request): Promise<StaffSession | null> {
  const token = readSessionToken(req, config);
  if (!token) return null;
  const session = await store.findSession(hashSessionToken(token), config.idleTimeoutMs);
  if (!session) return null;
  // Sliding idle timeout with at most one write per minute per session.
  if (Date.now() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await store.touchSession(session.sessionId);
    session.lastSeenAt = new Date();
  }
  return session;
}

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence for cookie-authenticated writes: SameSite=Lax cookie + exact match of Origin
 * against ALLOWED_ORIGINS. Browsers send Origin on every fetch POST; Sec-Fetch-Site covers a
 * same-origin request without Origin. Anything else is refused. Shared with the scheduler gateway.
 */
export function isAllowedWrite(config: AuthConfig, req: Request): boolean {
  if (SAFE.has(req.method)) return true;
  const origin = req.get("origin");
  return origin ? config.allowedOrigins.includes(origin) : req.get("sec-fetch-site") === "same-origin";
}

export function requireSameOrigin(config: AuthConfig, message = "This request must come from the school website."): RequestHandler {
  return (req, res, next) => {
    if (!isAllowedWrite(config, req)) { res.status(403).json({ message }); return; }
    next();
  };
}

export type StaffLocals = { staff: StaffSession };

export function requireStaff(store: AuthStore, config: AuthConfig, options: {
  roles?: readonly StaffRole[]; allowPasswordChange?: boolean; unauthenticatedMessage?: string; forbiddenMessage?: string;
} = {}): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await loadSession(store, config, req);
      if (!session) {
        clearSessionCookie(res, config);
        res.status(401).json({ message: options.unauthenticatedMessage ?? "Your session has expired. Sign in again." });
        return;
      }
      const access = accessFor(session);
      const allowed = access === "password-change"
        ? options.allowPasswordChange === true
        : !options.roles || options.roles.includes(access);
      if (!allowed) {
        res.status(403).json({ message: options.forbiddenMessage ?? "You do not have access to this staff area." });
        return;
      }
      res.locals.staff = session;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** 415 unless the body is declared as JSON (defence in depth next to the Origin check). */
export const requireJson: RequestHandler = (req, res, next) => {
  if (/^application\/json\s*(;|$)/i.test(req.get("content-type") ?? "")) { next(); return; }
  res.status(415).json({ message: "Send the request as JSON." });
};
