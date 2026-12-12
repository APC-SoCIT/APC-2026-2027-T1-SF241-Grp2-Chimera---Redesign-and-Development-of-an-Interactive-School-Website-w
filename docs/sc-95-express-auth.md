# SC-95: Staff auth in the Express backend (replacing Supabase Auth)

Status: **Phase 1 (core) built, uncommitted on feat/SC-95-express-auth.** Browser-access design (Section 3) needs lead approval before Phase 2.

## 1. Audit: where Supabase Auth is used (main @ 0eccc37)

### Frontend: supabase.auth.*
| File | Use |
|---|---|
| src/lib/supabase.ts | getStaffSupabaseClient(): persistSession + autoRefreshToken (session in localStorage) |
| src/lib/staff-auth.ts | signInWithPassword, getSession (expiry), signOut({scope:"local"}), rpc get_staff_portal_role |
| src/router/index.ts | beforeEach guard calls getStaffPortalRole() per staffRole route, redirects to login/password-change |
| src/views/LoginView.vue | signInStaff() |
| src/views/StaffDashboardView.vue | onAuthStateChange, expiry timer from session.expires_at, signOut, passes access_token to the scheduler iframe, user.app_metadata.chimera_staff_provisioning.full_name |
| src/views/StaffPasswordChangeView.vue | getSession for bearer, POST /api/staff/accounts (complete-password-change), signOut |
| src/views/CmsPreviewView.vue | getSession (name from app_metadata), rpc list_staff_accounts as access probe, signOut |
| src/components/StaffAccountsPanel.vue | getSession bearer for POST /api/staff/accounts (create/reset/deactivate); rpc list_staff_accounts, assign_staff_role |
| src/components/CoordinatorSchedulerPanel.vue + services/scheduler/web/portal.js | postMessage SNCS_SCHEDULER_SESSION token, portal.js sends it as Authorization: Bearer to /api/scheduler |
| src/lib/enrollment/registrar.ts | getSession bearer for POST /api/staff/status-email |

### Backend
| File | Use |
|---|---|
| server/staff-accounts.ts (api/staff/accounts.ts) | auth.getUser(token); auth.admin.createUser / updateUserById (password, ban_duration, app_metadata actions); signInWithPassword to verify the temporary password; rpc can_manage_staff_accounts, get_staff_auth_target, get_staff_deactivation_target |
| server/scheduler.ts (api/scheduler.ts) | auth.getUser(token) with publishable key + user JWT; rpc get_staff_portal_role; forwards X-SNCS-Actor = Supabase user id |
| server/status-email.ts (api/staff/status-email.ts) | creates a client with the user's bearer JWT; rpc get_registrar_application, record_status_email (rely on auth.uid()) |
| services/scheduler (Python) | No Supabase Auth. Trusts the gateway secret and checks public.users.auth_user_id = X-SNCS-Actor, role, active. **Keeps working** because SC-95 keeps auth_user_id as the subject UUID. |
| supabase/functions/send-application-status-email | Legacy Resend edge function using the caller JWT; unused (Gmail replaced it). Recommend deleting. |

### SQL (supabase/migrations)
- auth.uid(): has_active_admin_access, get_staff_portal_role (sc13/sc20/sc19), list_staff_accounts, assign_staff_role (sc18/sc19/coordinator/sc56), require_registrar (+ 5 registrar RPCs), get_teacher_schedule (pb07, scheduler_audit), require_content_admin (+ 7 cms_* RPCs).
- auth.jwt() + auth.sessions: has_live_staff_session (sc19).
- auth.users triggers: link_provisioned_staff (sc18), sync_staff_auth_action (sc19), audit_staff_creation reads auth.users (sc19); users.auth_user_id FK to auth.users (sc13).
- Storage policies on storage.objects (pb01): 4 policies for resource-files / content-images gated by has_active_admin_access() (auth.uid()).
- Public, no auth (unaffected): resources select policy, cms_public_content, public bucket downloads.

### Browser -> Supabase direct calls that need a signed-in user
| Feature | Calls | Relies on |
|---|---|---|
| Portal role | rpc get_staff_portal_role | auth.uid() + has_live_staff_session |
| Staff accounts | rpc list_staff_accounts, assign_staff_role | can_manage_staff_accounts(auth.uid()), lock_staff_change |
| CMS (VITE_CMS_DATABASE) | rpc cms_list_content, cms_list_resources, cms_save_content, cms_save_resource, cms_set_status, cms_trash, cms_delete; storage upload content-images, upload resource-files, remove | require_content_admin; storage.objects admin policies |
| Registrar | rpc search_registrar_applications, get_registrar_application, set_application_requirement, update_application_status | require_registrar |
| Teacher schedule | rpc get_teacher_schedule | auth.uid() -> teacher link |
Total: 16 RPC call sites + 3 storage writes in 6 modules (staff-auth.ts, StaffAccountsPanel.vue, CmsPreviewView.vue, cms/database.ts via cms/workspace.ts, enrollment/registrar.ts, schedule/teacher-schedule.ts).

### Tests/mocks touching Supabase Auth
src: staff-auth.test, StaffDashboardView/Sidebar/State tests, TeacherAccess.test, CmsPreviewView.test, StaffPortalPanels.test, RegistrarApplicationDetail.test, TeacherSchedulePanel.test. server: staff-accounts.test, scheduler.test, admin-auth/protected-admin/teacher-schedule/cms-database migration tests (stub auth.uid/auth.jwt/auth.sessions), services/scheduler/gateway.integration.test.ts.

## 2. Design (Phase 1 + Phase 2, implemented)
- **Passwords:** argon2id via `argon2` (OWASP m=19 MiB, t=2, p=1). Supabase bcrypt hashes copied verbatim, verified with `bcryptjs`, rehashed to argon2id on the next sign-in (compare-and-swap). Unknown/inactive accounts still pay one verify (timing). 12-char / 72-byte rule kept.
- **argon2 loading (Phase 2):** `server/auth/passwords.ts` loads the native module lazily and runs a self-test hash. If the binary will not load, `checkAuthRuntime()` logs `SC-95 STAFF SIGN-IN DISABLED: ...`, `GET /api/auth/health` answers 503 and every auth/portal route answers 503 (fails closed; no crash, no login). Tested by mocking the module (`server/auth/argon2-unavailable.test.ts`). **Must be confirmed on a Vercel preview deploy** (linux-x64 prebuild, pnpm `allowBuilds: argon2: false`), together with the dynamic routes `api/auth/[action].ts` and `api/portal/[action].ts`.
- **Sessions:** opaque 256-bit token in the cookie, SHA-256 in public.sessions. Every request joins users, so deactivation, role change, reset and logout apply on the next request. Idle 120 min (sliding, at most one write/min) / absolute 12 h, via `AUTH_SESSION_IDLE_MINUTES` / `AUTH_SESSION_ABSOLUTE_MINUTES`.
- **Cookie:** `__Host-sncs_staff` (all origins https) / `sncs_staff` (all origins localhost http); HttpOnly, Secure, SameSite=Lax, Path=/. JS never sees the token.
- **CSRF / origins (Phase 2):** SameSite=Lax + exact match of the Origin header against `ALLOWED_ORIGINS` (comma-separated; no wildcards, no paths; https except an all-localhost list; no mixing) on every non-GET, fallback `Sec-Fetch-Site: same-origin`. Previews must be listed explicitly. `APP_ORIGIN` is only a fallback (and is still the enrollment/Turnstile origin). The scheduler gateway uses the same check (`isAllowedWrite`).
- **Rate limiting:** express-rate-limit with a Postgres store (auth_rate_limits; HMAC keys). Login limits count **failed attempts only** (successful sign-ins are given back, so a school behind one public IP is not locked out): 60 failures/15 min per IP; **8 failures/15 min per email + IP** (the strict limit); and a loose ceiling of 100 failures/15 min per email across all addresses. Because the strict key includes the IP, failures from other addresses cannot lock the real owner out; only an attack of roughly 100 failures per 15 min from many addresses reaches the ceiling (add a progressive delay or CAPTCHA if that is ever seen). Password change 10/15 min per user; account admin 30/15 min per actor. JSON-only: login, password, accounts and portal routes answer 415 unless Content-Type is application/json.
- **Error messages:** the portal passes through only messages raised by our own SQL (codes 42501, P0002, 22023, text starting with a capital letter); raw Postgres text and constraint names map to fixed generic messages. Server error logs carry only the error class and a short code (SQLSTATE / ECONNREFUSED), never message text.
- **Browser data calls (decision (a), Phase 2):** every authenticated browser->Supabase call now goes through `POST /api/portal/<function>`. Express checks cookie session + role (allowlist in `server/auth/staff-functions.ts`, argument names/types validated), then runs the existing SQL function over its own Postgres connection in a transaction with `set local role authenticated` and `request.jwt.claims = {sub: users.auth_user_id, session_id: public.sessions.id, role: authenticated}`, so auth.uid() and every SQL role check keep working. `has_live_staff_session()` (migration 0002) now checks public.sessions, so SQL stays a real second layer. Only SQLSTATEs raised by our own SQL are shown to the browser (42501->403, P0002->404, 23505/40001->409, data errors->400); anything else is a logged 500. No JWT secret is used anywhere.
- **Uploads:** `POST /api/portal/sign-upload` (Admin only) validates bucket, path pattern and content type, then issues a Supabase signed upload URL with the server key; the browser uploads to that URL with the public client. Removals: `POST /api/portal/remove-files` (Admin, at most 50 validated paths).
- **Frontend:** no `supabase.auth.*` calls remain. `src/lib/staff-auth.ts` uses /api/auth/session, /login, /logout, /password; `src/lib/staff-api.ts` provides `staffFetch` (same-origin, cookie) and `staffClient()` (same rpc()/storage shape, so call sites changed by one identifier). Any 401 ends the dashboard at once (`onStaffSessionEnded`); the dashboard re-checks the session at its deadline and when the tab becomes visible. The browser Supabase client is only for public anonymous reads (persistSession false). The scheduler iframe no longer receives a token: the panel only posts `{type: SNCS_SCHEDULER_SESSION, active: true}` and portal.js sends same-origin requests with the cookie.
- **Password reset:** unchanged flow. Admin generates a temporary password -> must_change_password, all sessions revoked -> user signs in with access "password-change" and must submit temporary + new password -> all sessions revoked, fresh one issued. **Self-service email reset is out of scope (future work):** hashed single-use token, 30-min expiry, Gmail sender; table staff_password_reset_tokens(id uuid, user_id, token_hash unique, expires_at, used_at, created_at).
- **Protected Admin:** cannot be reset or deactivated through any API (SQL refuses; guard_protected_admin blocks at the write). Recovery is the break-glass script only (Section 6).
- **Identity:** users.auth_user_id stays the subject UUID (detached from auth.users). Scheduler (X-SNCS-Actor), audit and *_target(uuid) functions unchanged.

## 3. Every login and validation path
| # | Path (file) | Validates | Roles | Fails with |
|---|---|---|---|---|
| 1 | POST /api/auth/login (server/auth/routes.ts, api/auth/[action].ts) | Origin in ALLOWED_ORIGINS; IP and per-email rate limits; email/password shape; argon2id or bcrypt verify; account active | all staff | 403 origin; 422 bad body; 401 same message for unknown/wrong/inactive; 429; 503 if argon2/DB/config unavailable |
| 2 | GET /api/auth/session (routes.ts) | cookie token -> hash -> live, unrevoked, unexpired (idle + absolute) session joined to active user | all | 401 (cookie cleared) |
| 3 | POST /api/auth/logout (routes.ts) | Origin; revokes the session row | all | 403 origin; always clears the cookie (204) |
| 4 | POST /api/auth/password (routes.ts) | Origin; session with access password-change; rate limit; temporary password verify; new password rule, different from temporary; compare-and-swap via staff_auth_complete_password_change | password-change only | 401; 403 wrong temporary / not pending; 422; 429 |
| 5 | GET /api/auth/health (server/auth/index.ts) | config + argon2 self-test | public | 503 (logged) |
| 6 | POST /api/staff/accounts (server/auth/staff-accounts.ts via server/staff-accounts.ts, api/staff/accounts.ts) | Origin; session; actor can_manage_staff_accounts; action create/reset-password/deactivate/complete-password-change; SQL staff_auth_* refuse protected Admin, self, inactive, unauthorized | Admin with manage_staff_accounts (complete-password-change: the pending user) | 401; 403; 409 duplicate; 422; 429 |
| 7 | POST /api/portal/<fn> (server/auth/portal.ts, api/portal/[action].ts; server/auth/staff-functions.ts) | Origin; session; role allowlist per function; argument names/types; then SQL guard (require_* / get_staff_portal_role -> has_live_staff_session) under claims | list_staff_accounts, assign_staff_role, cms_*: admin; search/get_registrar_application, set_application_requirement, update_application_status: registrar; get_teacher_schedule: teacher | 401; 403 (Express or SQL 42501); 404 unknown or server-only fn (record_status_email); 422 bad args; mapped SQL codes |
| 8 | POST /api/portal/sign-upload, /remove-files (portal.ts, server/auth/storage.ts) | Origin; Admin session; bucket content-images (YYYY/name.png/jpg/webp) or resource-files (uploads/name.pdf); content type; at most 50 removals | admin | 401; 403; 422; 503 storage not configured |
| 9 | /api/scheduler (server/scheduler.ts, api/scheduler.ts) | any staff cookie present (else 401 even if unconfigured); scheduler configured; session live; access academic_coordinator (pending change refused); Origin on writes; actor = session subject (forged X-SNCS-Actor ignored) | academic_coordinator | 401; 403; 503 |
| 10 | POST /api/staff/status-email (server/status-email.ts, api/staff/status-email.ts) | session; access registrar; Origin; Gmail configured; reference format; get_registrar_application under claims (SQL registrar check); record_status_email server-side | registrar | 401; 403; 400; 404; 502 send failure; 503 |
| 11 | Vue router guard (src/router/index.ts, unchanged code) | getStaffPortalRole() = GET /api/auth/session access must equal route meta.staffRole | per route | password-change -> /login/change-password; anything else or error -> /login |
| 12 | Dashboard session mirror (src/views/StaffDashboardView.vue) | initial session, deadline re-check, visibilitychange re-check, any 401 from staffFetch | per dashboard | clears records, goes to /login |
| 13 | public.has_live_staff_session() (migration 0002) | claims session_id = live public.sessions row of auth.uid(), active user | SQL second layer for every role function | function returns false -> SQL raises 42501 |
| 14 | guard_protected_admin trigger + users_protected_admin_check (0002) | protected Admin stays active admin with manage_staff_accounts; forced change only with sncs.break_glass = on | DB | write rejected |
| 15 | scripts/break-glass/reset-protected-admin.ts | --confirm; DATABASE_URL owner connection; target must be the protected Admin | operator only | exits non-zero with a clear message |

## 4. Migrations and cutover plan
Files (never run against a live database without approval):
- `supabase/migrations/202612120001_sc95_express_auth.sql` (pre-cutover, additive; Supabase Auth keeps working) + rollback `supabase/rollback/202612120001_sc95_express_auth_rollback.sql`.
- `supabase/migrations/202612120002_sc95_cutover_sessions.sql` (apply at cutover, with the deploy): final Credential Sync (idempotent; never overwrites argon2id), has_live_staff_session() on public.sessions, drops the auth.users triggers chimera_link_provisioned_staff / chimera_sync_staff_auth_action, relaxes users_protected_admin_check to allow a pending change, guard_protected_admin honors sncs.break_glass + rollback `supabase/rollback/202612120002_sc95_cutover_sessions_rollback.sql` (restores the Supabase-session versions and triggers).
Steps:
1. Backup. Apply 0001 then 0002 to a Supabase branch / local stack; run the PGlite tests (server/auth/*.integration.test.ts apply the real files).
2. Apply 0001 to production any time before cutover (Supabase Auth unaffected).
3. Set Vercel env: ALLOWED_ORIGINS (production, demo, each preview), AUTH_RATE_LIMIT_SECRET, DATABASE_URL (transaction pooler), SUPABASE_URL + SUPABASE_SECRET_KEY (signed uploads), optional timeouts. Deploy to a preview first and check /api/auth/health = 200, login, each role dashboard, an upload (argon2 + dynamic routes, see Section 2).
4. Cutover window (short freeze on staff password changes): apply 0002, then deploy the frontend + backend together. Old browser Supabase sessions stop working immediately (has_live_staff_session no longer accepts them).
5. Operator: disable email sign-in in Supabase Auth; delete auth.sessions / refresh tokens; delete the deployed Resend function if present (`supabase functions delete send-application-status-email`).
6. Staff with no Supabase password (password_hash null) need an Admin reset; a protected Admin without a hash uses break-glass.
7. Rollback: redeploy the previous build, run rollback 0002 then (only if needed) rollback 0001. Password changes made after cutover exist only as argon2id in public.users and would need resets under Supabase Auth.
8. Phase 3 cleanup (later migration): drop audit_staff_creation's auth.users lookup, sync_staff_auth_action / link functions, legacy auth.users rows after the rollback window.

## 5. Phase 2 server and frontend changes (summary)
Server: server/auth/{config (ALLOWED_ORIGINS), passwords (lazy argon2), store (callAsStaff), database (pgTransaction), session (isAllowedWrite), staff-functions, storage, portal, index (health, portal, 503), test-support, test-database}.ts; api/portal/[action].ts; server/{staff-accounts, scheduler, status-email, index}.ts.
Frontend: src/lib/{staff-api (new), staff-auth, supabase, enrollment/registrar, schedule/teacher-schedule, cms/workspace, cms/database}.ts; src/components/{StaffAccountsPanel, CoordinatorSchedulerPanel}.vue; src/views/{StaffDashboardView, StaffPasswordChangeView, CmsPreviewView}.vue; services/scheduler/web/portal.js. LoginView.vue and src/router/index.ts unchanged (same staff-auth API).
Resend: supabase/functions/send-application-status-email/index.ts deleted (dead; Gmail replaced it); supabase/functions/_shared/requirements.ts kept (still imported).

## 6. Break-glass: protected Admin recovery
`scripts/break-glass/reset-protected-admin.ts` is run **locally by a trusted operator**, never deployed (it is outside api/ and server/, imported by no route).
```
DATABASE_URL='<database owner connection string>' \
  node --import tsx scripts/break-glass/reset-protected-admin.ts \
  --email admin@school.example --operator "Full Name" --confirm
```
- Refuses without `--confirm`; reads the connection string from DATABASE_URL (or `--database-url`, with a shell-history warning); nothing is hardcoded.
- In one transaction: `set local sncs.break_glass = 'on'`, locks the account, refuses anything that is not the protected Admin, sets an argon2id temporary password, must_change_password = true, revokes all its sessions, writes audit `account.break_glass_reset` with the operator name.
- Prints the temporary password once. The Admin signs in, gets "password-change" and must choose a new password before any other access.
- Tested in PGlite (server/auth/staff-roles.integration.test.ts): reset, revocation, forced change, audit, refusal of non-protected/unknown accounts, and the DB still refusing a forced change without the break-glass setting.

## 7. Open risks
- argon2 native binary and the [action].ts dynamic routes are verified only locally; confirm on a Vercel preview.
- Supabase Storage signed upload URLs need SUPABASE_SECRET_KEY on the server; uploads fail closed (503) without it.
- Old Supabase Auth tokens stay in staff browsers' localStorage until cleared; they no longer grant anything after 0002.
- The public enrollment flow still uses APP_ORIGIN (single origin, bound to Turnstile hostname); unchanged by SC-95.
- Each portal call opens one short transaction through the pooler (pool max 2 per instance); watch connection counts under load. Each instance now holds two pg pools (server/supabase.ts and server/auth/database.ts): use the Supabase **transaction pooler (port 6543)** for DATABASE_URL (it works with set local / set_config(...,true)); consider attachDatabasePool from @vercel/functions.
- **sncs.break_glass is not a privilege boundary.** It is a custom setting any SQL session can set. guard_protected_admin honors it, and users_protected_admin_check no longer forbids a pending password change. The real protection is that the browser roles (anon/authenticated) cannot write public.users, so only the backend/owner connection can. Follow-up: give the backend a dedicated limited login role (only the needed grants plus membership in authenticated) instead of the database owner, and optionally have the trigger require session_user to be that owner role. Also pre-existing: nothing stops is_protected_admin going from true to false for the owner role.
- Per-IP limits rely on x-vercel-forwarded-for being set by Vercel's edge; a CDN in front of Vercel would make every client share one key.
