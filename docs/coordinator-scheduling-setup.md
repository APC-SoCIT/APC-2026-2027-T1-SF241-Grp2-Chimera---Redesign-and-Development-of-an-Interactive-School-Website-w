# Academic Coordinator scheduling setup

The existing `/login` flow sends verified `academic_coordinator` accounts to
`/academic-coordinator`. That dashboard now embeds the existing scheduling
workspace. Teachers, Registrars and Admins cannot use its coordinator data API.
The existing Supabase staff-role migrations and a real coordinator account must
already be present; this change does not grant roles or create accounts.

## Local startup

1. Use Node.js 24 and install dependencies with `pnpm install --frozen-lockfile`.
2. Copy `.env.example` to ignored `.env.local` and fill the public Supabase URL
   and publishable key for the same project used by the staff portal. Never use
   a secret/service-role key in a `VITE_` variable.
3. Set `APP_ORIGIN=http://localhost:5173` to match Vite.
4. Run `pnpm dev:server` and `pnpm dev` in separate terminals. The website backend
   runs the scheduler and Vite proxies `/api` to Express.
5. Open `http://localhost:5173/login` and sign in with an Academic Coordinator
   account. Its scheduling dashboard opens automatically.

The backend loads `.env` and then `.env.local`. Process variables take priority.
Restart the backend after changing its environment. Local scheduling uses the
existing SQLite workspaces and versions at
`services/scheduler/.local/scheduler.sqlite3`. Set `SCHEDULER_DB` to a different
path for isolated testing. Keep SQLite databases and client inputs out of Git.

The scheduling gateway uses the public Supabase key plus the user's current
bearer token. It verifies `auth.getUser` and `get_staff_portal_role` on each request,
including reads and downloads. A revoked session, inactive account, pending
password change or other role does not grant scheduling access. Only the empty
HTML/CSS/JS shell is available without sign-in; school data is not embedded in it.

The parent dashboard sends the current access token only to its own same-origin
frame, in memory. Refresh updates the token; access loss removes the frame.
Tokens are not placed in URLs, exports or localStorage by the scheduler bridge.
Express invokes the scheduler after the same-origin and staff role checks.
CP-SAT runs in a local WebAssembly worker thread. The app allows one solve at a
time and caps search at 60 seconds. Each successful timetable receives an
independent check before it is recorded as a draft.

## Backend readiness and independent services

`GET /api/health` reports backend startup and scheduling and enrollment
configuration. A protected scheduler health request checks the schedule store.
Enrollment returns 503 when its own credentials are missing. The
[enrollment setup guide](enrollment-setup.md) lists them.

## Single Hostinger deployment

Configure one Node.js 24 Web App with the Express preset. The build command is
`pnpm build` and the start command is `pnpm start`. The compiled server serves
Vue, existing APIs, the coordinator workbench, and the WebAssembly scheduler.
Set `APP_ORIGIN` to the deployed website origin and set `VITE_SITE_URL` at build
time. Use the app's assigned `PORT` and bind to `0.0.0.0`.

In production, the scheduler uses the existing private `sncs_scheduler`
PostgreSQL schema. Provide the server-only Supabase `DATABASE_URL` with a verified
TLS connection. Set `SCHEDULER_PROJECT_REF` if the project reference cannot be
derived from the Supabase URL. Before staging, verify that the checked-in private
scheduler migration has been applied to the intended database. The Express app
does not create the production schema. [Legacy Vercel setup](scheduler-hosting.md)
documents the separate Python adapter.

For a loopback test of the production build, set `HOST=127.0.0.1`,
`SCHEDULER_STORAGE=sqlite`, and `SCHEDULER_DB` to an isolated local file.
Set `APP_ORIGIN` to that local URL and run `pnpm build` and `pnpm start`.

## Verification

`pnpm test` covers the website, API, staff portal, and scheduler storage.
`pnpm test:scheduler-gateway` exercises coordinator authorization, Excel preview,
manual edits, WebAssembly generation, immutable runs, CSV exports and publication
through the Express app with a synthetic staff session and temporary SQLite
database. `pnpm test:scheduler` still exercises the Python reference and
workbench rendering. Run a staging check on the actual Hostinger plan before
production use.
