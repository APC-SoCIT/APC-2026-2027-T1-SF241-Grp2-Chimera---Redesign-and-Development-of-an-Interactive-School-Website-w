/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261114
 * Modified by: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Modified Date: 20261212 (SC-95: backend session cookie instead of Supabase Auth admin calls)
 */
// POST /api/staff/accounts now runs server/auth/staff-accounts.ts: same actions, status codes and
// messages, authenticated by the staff session cookie; account changes go through the
// staff_auth_* database functions (lock, write, session revocation and audit in one statement).
import { authDepsFromEnv, createAuthApp, type AuthDepsSource } from "./auth/index.js";

export function createStaffAccountsApi(env = process.env, deps: AuthDepsSource = () => authDepsFromEnv(env)) {
  return createAuthApp(deps, { auth: false, staffAccounts: true });
}
