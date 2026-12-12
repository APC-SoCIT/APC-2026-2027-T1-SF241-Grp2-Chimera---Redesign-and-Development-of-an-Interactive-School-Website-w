/*
 * Author: Jan Sultan | Email: jgsultan@student.apc.edu.ph
 * Created Date: 20261212
 */
// SC-95: staff portal data (/api/portal/<function>, /api/portal/sign-upload, /api/portal/remove-files).
import { authDepsFromEnv, createAuthApp } from "../../server/auth/index.js";

export default createAuthApp(() => authDepsFromEnv(), { auth: false, portal: true });
