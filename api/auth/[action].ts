/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95: /api/auth/login, /api/auth/session, /api/auth/logout, /api/auth/password.
import { authDepsFromEnv, createAuthApp } from "../../server/auth/index.js";
import { vercelClientIp } from "../../server/runtime.js";

export default createAuthApp(() => authDepsFromEnv(), { clientIp: vercelClientIp });
