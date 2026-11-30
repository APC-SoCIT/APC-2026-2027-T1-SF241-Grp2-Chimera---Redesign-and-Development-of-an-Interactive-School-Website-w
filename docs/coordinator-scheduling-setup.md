# Academic Coordinator scheduling setup

The existing `/login` flow sends verified `academic_coordinator` accounts to
`/academic-coordinator`. That dashboard now embeds the existing scheduling
workspace. Teachers, Registrars and Admins cannot use its coordinator data API.
The existing Supabase staff-role migrations and a real coordinator account must
already be present; this change does not grant roles or create accounts.

## Local startup

1. Install Node dependencies with `pnpm install --frozen-lockfile`.
2. Install Python dependencies with `python -m pip install -r services/scheduler/requirements.txt`.
3. Copy `.env.example` to ignored `.env.local` and fill the public Supabase URL
   and publishable key for the same project used by the staff portal. Never use
   a secret/service-role key in a `VITE_` variable.
4. Generate a random `SCHEDULER_INTERNAL_SECRET` with at least 32 characters.
   Set `SCHEDULER_URL=http://127.0.0.1:8766`, `SCHEDULER_AUTOSTART=true`, and
   `APP_ORIGIN=http://localhost:5173`.
5. Run `pnpm dev:server` and `pnpm dev` in separate terminals. The backend launcher
   starts the protected Python service and Express; Vite proxies `/api` to Express.
6. Open `http://localhost:5173/login` and sign in with an Academic Coordinator
   account. Its scheduling dashboard opens automatically.

The backend loads `.env` and then `.env.local`. Already-set process variables take
priority. Restart it after environment changes. `SCHEDULER_PYTHON` optionally names
a Python executable; a scheduler `.venv` is used when present. `SCHEDULER_DB` is
relative to the repository root, or may be an absolute path. Keep the local
database and all client inputs out of Git.

The scheduling gateway uses the public Supabase key plus the user's current
bearer token. It verifies `auth.getUser` and `get_staff_portal_role` on each request,
including reads and downloads. A revoked session, inactive account, pending
password change or other role does not grant scheduling access. Only the empty
HTML/CSS/JS shell is available without sign-in; school data is not embedded in it.

The parent dashboard sends the current access token only to its own same-origin
frame, in memory. Refresh updates the token; access loss removes the frame.
Tokens are not placed in URLs, exports or localStorage by the scheduler bridge.
The server sends the internal gateway secret plus the verified actor UUID and
role to Python, never the browser's bearer token or cookies. Python in `--gateway` mode rejects direct unauthenticated
requests, including health requests. The standalone `python app.py serve` remains
a separate, loopback-only development preview.

## Backend readiness and independent services

`GET /api/health` reports backend startup and whether scheduling/enrollment are
configured. An authenticated scheduling health request checks the real Python
service. Missing enrollment secrets no longer crash the entire backend: enrollment
returns 503 while staff sign-in and scheduling can operate. This does not replace
the missing enrollment configuration with test credentials or bypass CAPTCHA.

In this checkout, the existing project's public Supabase settings were restored
locally and a new internal gateway secret was generated. Scheduling startup,
guarded health and real Supabase invalid-session rejection were verified.
Enrollment still needs its genuine `SUPABASE_SECRET_KEY` (or service-role key),
`DATABASE_URL` and matching Turnstile site/secret keys. The local hostname/origin
and generated `IP_HASH_SECRET` are prepared. The missing provider/database
credentials were not available locally and were not invented.

## Hosted deployment boundary

The Vercel Node adapter is `api/scheduler.ts`; it includes the workbench assets.
Set its server-side `SCHEDULER_URL` and `SCHEDULER_INTERNAL_SECRET`, alongside the
same public Supabase settings and exact `APP_ORIGIN`. Do not use a browser-visible
URL or a `VITE_` variable for the internal secret.

Production uses a separate Vercel Python project with OR-Tools and private
Supabase snapshot storage; SQLite is used only for local preparation/testing.
The Python service requires the internal gateway secret and verified actor
headers. Hosted solves are capped at 240 seconds within a 300-second function.
See [Python hosting](scheduler-hosting.md) for deployment, migrations and TLS.
Academic Coordinator was confirmed as publisher on 30 November 2026.

## Verification

`pnpm test` covers the role gateway, session frame, dashboard expiry and backend
startup alongside existing website tests. `pnpm test:scheduler` requires Python
and checks constraints, internal-secret enforcement and the portal bridge.
`pnpm test:scheduler-gateway` additionally starts a temporary real Python service,
uses a synthetic coordinator Auth fixture, saves and generates a timetable through
Express, reopens the immutable version, and downloads its CSV. It is separate
from website-only CI because OR-Tools must be installed first.

Live coordinator sign-in, draft generation, both timetable projections and the
persisted actor were verified on 29–30 November. Ordinary Teacher browser
acceptance against an approved school publication still needs real school
account links and confirmed inputs. See the dated release verification reports.

## School inputs to confirm

The client load is a starting point; confirm that it is the latest revision.
For each school year/term, obtain:

- The section/strand list and the required subjects and weekly meeting counts
  for each section, independently of whether a teacher is already assigned.
- Teacher assignments, regular workload/other teaching minutes, approved
  allowances, and any fixed unavailable days/times. Automatic section allocation
  can select eligible sections; the curriculum must still list those sections.
- Bell times by grade group: school days, arrival/routines, 45/60-minute class
  slots, recess, lunch where applicable, and dismissal/supervision windows.
  Confirm the current Grade 12 morning/afternoon arrangement; earlier messages
  differed. The firm latest end is 17:00.
- Each section's adviser(s) and required routine, break, homeroom and dismissal
  supervision.
- Home classrooms and available Computer/TLE/other labs, subject room types and
  eligible rooms, plus any fixed class/lab meetings with day, start, end and room.
- The final approved rules and exceptions. The newer no-vacant/half-day rules
  remain on their separate workstream; entering a note does not activate a new
  solver constraint. Current meeting lengths are 45 or 60 minutes: a 225-minute
  requirement could be 3×60 + 1×45 only if the coordinator approves that pattern.

Teacher portal account linking is an identity mapping, not a solver input:
the load's teacher code/name is connected to that person's existing active
Teacher login. Admin creates the real staff accounts; Coordinator selects the
matching account under Teachers and uses **Save period & account links**.
Passwords are not needed for linking. Draft generation works without these
links; the current school-publication flow requires every teacher to be linked.

## Full published timetable (SC-65)

Coordinator **Published timetable** opens the selected period's frozen published
version in read-only mode. Switch between Class schedules and Teacher schedules,
select any section/teacher, and print or download the published projections.
The heading records the source version and Philippine publication time. Working
draft changes do not alter the display; an empty/unverifiable publication never
falls back to a draft. The ordinary Teacher portal remains restricted to that
teacher's own published meetings and adviser duties. This is a signed-in staff
feature; the Jira story does not grant anonymous website visitors access.
