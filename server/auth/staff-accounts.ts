/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95 drop-in replacement for server/staff-accounts.ts (POST /api/staff/accounts) that uses
// the backend session cookie and the staff_auth_* database functions instead of Supabase Auth
// admin calls. Same actions, status codes and messages, so StaffAccountsPanel needs no change
// beyond dropping its bearer token. Mounted through server/staff-accounts.ts.
import express from "express";
import { randomBytes } from "node:crypto";
import type { AuthConfig } from "./config.js";
import { hashPassword, isAcceptablePassword } from "./passwords.js";
import { limiter, PostgresRateLimitStore } from "./rate-limit.js";
import { completeForcedPasswordChange } from "./routes.js";
import { requireJson, requireSameOrigin, requireStaff } from "./session.js";
import { DuplicateStaffEmailError, type AuthStore, type StaffSession } from "./store.js";
import { STAFF_ROLES, type StaffRole } from "./types.js";

export function createSessionStaffAccountsApi({ store, config }: { store: AuthStore; config: AuthConfig }) {
  const app = express.Router();
  const actorLimiter = limiter({
    store: new PostgresRateLimitStore(store, config.rateLimitSecret, "staff-accounts"), windowMs: 15 * 60_000, limit: 30,
    message: "Too many account changes. Wait a few minutes and try again.",
    key: req => (req.res?.locals.staff as StaffSession | undefined)?.userId ?? "-",
  });
  app.post("/api/staff/accounts", (_req, res, next) => { res.set("Cache-Control", "no-store"); next(); },
    requireSameOrigin(config),
    requireStaff(store, config, { allowPasswordChange: true, unauthenticatedMessage: "Sign in to manage staff accounts." }),
    actorLimiter, requireJson, express.json({ limit: "4kb" }), async (req, res) => {
      const staff = res.locals.staff as StaffSession;
      const { email, fullName, password, role, action, staffId, temporaryPassword } = req.body ?? {};

      if (action === "complete-password-change") {
        const outcome = await completeForcedPasswordChange(store, config, res, staff, temporaryPassword, password, req.get("user-agent"));
        res.status(outcome.status).json(outcome.body);
        return;
      }

      if (staff.mustChangePassword || !(await store.canManageStaff(staff.subject))) {
        res.status(403).json({ message: "You do not have permission to manage staff accounts." });
        return;
      }

      if (action === "reset-password" || action === "deactivate") {
        if (typeof staffId !== "string" || !/^[1-9][0-9]{0,18}$/.test(staffId) || BigInt(staffId) > 9223372036854775807n) {
          res.status(422).json({ message: "Choose a valid staff account." });
          return;
        }
        if (action === "deactivate") {
          // Revokes every session of the target in the same transaction: the next request is 401.
          const done = await store.deactivateStaff(staff.subject, staffId);
          if (!done) {
            res.status(403).json({ message: "This account cannot be deactivated. Protected top-level Admins and your own account must remain active." });
            return;
          }
          res.json({ message: "Staff account deactivated." });
          return;
        }
        const generatedPassword = randomBytes(24).toString("base64url") + "aA1!";
        const done = await store.resetStaffPassword(staff.subject, staffId, await hashPassword(generatedPassword));
        if (!done) {
          res.status(403).json({ message: "This account cannot be reset. Protected top-level Admin password recovery requires a trusted operator; choose another active account with a linked login." });
          return;
        }
        res.json({ temporaryPassword: generatedPassword });
        return;
      }
      if (action !== undefined) {
        res.status(422).json({ message: "Unknown staff account action." });
        return;
      }
      const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
      const name = typeof fullName === "string" ? fullName.trim() : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || normalizedEmail.length > 254 ||
        !name || name.length > 150 || !isAcceptablePassword(password) || !STAFF_ROLES.includes(role)) {
        res.status(422).json({ message: "Enter a valid name, email, role, and a password of at least 12 characters and at most 72 bytes." });
        return;
      }
      try {
        await store.createStaff(staff.subject, { email: normalizedEmail, fullName: name, role: role as StaffRole, passwordHash: await hashPassword(password) });
      } catch (error) {
        if (error instanceof DuplicateStaffEmailError) {
          res.status(409).json({ message: "A staff account already exists for this email." });
          return;
        }
        throw error;
      }
      res.status(201).json({ message: "Staff account created." });
    });
  return app;
}
