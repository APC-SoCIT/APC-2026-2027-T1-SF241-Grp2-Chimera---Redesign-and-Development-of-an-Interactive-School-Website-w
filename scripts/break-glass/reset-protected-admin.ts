/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 *
 * SC-95 BREAK-GLASS: recover the protected top-level Admin's sign-in.
 * Run LOCALLY by a trusted operator only. Never deploy, import from api/, or expose as a route.
 *
 *   DATABASE_URL='<owner connection string>' node --import tsx scripts/break-glass/reset-protected-admin.ts \
 *     --email admin@school.example --operator "Full Name" --confirm
 *
 * DATABASE_URL must be the database owner (postgres) connection, read from the environment
 * (preferred) or --database-url. The script sets a new temporary password (argon2id), forces a
 * password change at next sign-in, revokes every session of that account and writes an audit
 * log entry, all in one transaction. The temporary password is printed once; share it in person.
 */
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { authPool, pgTransaction } from "../../server/auth/database.js";
import { hashPassword } from "../../server/auth/passwords.js";
import type { Transaction } from "../../server/auth/store.js";

export class BreakGlassError extends Error {}

export function generateTemporaryPassword() {
  return randomBytes(24).toString("base64url") + "aA1!";
}

export async function resetProtectedAdmin(transaction: Transaction, input: { email: string; operator: string; temporaryPassword?: string }) {
  const email = input.email.trim().toLowerCase();
  const operator = input.operator.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BreakGlassError("Give the protected Admin's email with --email.");
  if (!operator || operator.length > 150) throw new BreakGlassError("Give your name with --operator for the audit log.");
  const temporaryPassword = input.temporaryPassword ?? generateTemporaryPassword();
  const hash = await hashPassword(temporaryPassword);
  return transaction(async (tx) => {
    // Allows guard_protected_admin() to accept the forced change for this transaction only.
    await tx.query("set local sncs.break_glass = 'on'");
    const { rows } = await tx.query<{ id: string; is_protected_admin: boolean }>(
      "select id::text, is_protected_admin from public.users where lower(email) = $1 and role = 'admin' for update", [email]);
    if (!rows[0]) throw new BreakGlassError("No Admin account has that email.");
    if (!rows[0].is_protected_admin) throw new BreakGlassError("That account is not the protected top-level Admin. Use Reset in the staff portal instead.");
    const id = rows[0].id;
    await tx.query("update public.users set password_hash = $2, must_change_password = true, password_changed_at = now() where id = $1::bigint", [id, hash]);
    const revoked = await tx.query("update public.sessions set revoked_at = now() where user_id = $1::bigint and revoked_at is null returning id", [id]);
    await tx.query("insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, new_value) " +
      "values (null, 'account.break_glass_reset', 'users', $1::bigint, jsonb_build_object('operator', $2::text))", [id, operator]);
    return { userId: id, temporaryPassword, sessionsRevoked: revoked.rows.length };
  });
}

function argument(args: string[], name: string) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(args: string[]) {
  if (!args.includes("--confirm")) {
    console.error("Refusing to run without --confirm. Read the header of this file first.");
    process.exitCode = 2;
    return;
  }
  const databaseUrl = argument(args, "--database-url") ?? process.env.DATABASE_URL;
  if (argument(args, "--database-url")) console.error("Warning: --database-url can end up in shell history; prefer DATABASE_URL.");
  if (!databaseUrl) throw new BreakGlassError("Set DATABASE_URL (database owner connection) before running.");
  const pool = authPool(databaseUrl, process.env.DATABASE_SSL_CA);
  try {
    const result = await resetProtectedAdmin(pgTransaction(pool), { email: argument(args, "--email") ?? "", operator: argument(args, "--operator") ?? "" });
    console.log("Protected Admin reset. Sessions revoked: " + result.sessionsRevoked);
    console.log("Temporary password (shown once): " + result.temporaryPassword);
    console.log("They must sign in and choose a new password before any other access.");
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof BreakGlassError ? error.message : "Break-glass reset failed: " + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  });
}
