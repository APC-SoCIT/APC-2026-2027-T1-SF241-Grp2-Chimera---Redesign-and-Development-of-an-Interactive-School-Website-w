# Python scheduler hosting

This is the current production architecture. The proposed integrated Express
scheduler remains on a separate checkpoint branch and is not part of this release.

The website's server-side coordinator gateway calls a separate Vercel Python
project, `sncs-python-scheduler`. Scheduling workspaces and immutable run snapshots
are stored in the existing Supabase school project `ddjfwiaifkpmlnyrsxnx`, in the
`sncs-management-system` organization `lsmtsuamvkashrxqczzn`.

The migration adds private `sncs_scheduler.workspaces` and `sncs_scheduler.runs`
tables, alongside the existing public school schema. It does not migrate or alter
the existing public teachers, teaching loads, scheduling, enrollment or account
tables. Browser roles have no privileges on the private schema; RLS is enabled.
The server uses the database connection, after the website gateway verifies the
current coordinator session and role. Snapshot storage is not synchronization
with the existing public scheduling tables.

## Deploy Python

Run `node scripts/stage-scheduler.mjs PATH` from the repository root. This copies
only runtime source into PATH, excluding local databases and client files.
Deploy that directory to the Python Vercel project. Python 3.12 is pinned.

Production environment:

- `DATABASE_URL`: Secret, the full Supabase PostgreSQL pooler URI with the actual
  database password. Session or transaction pooling works; prepared statements
  are disabled. TLS certificates and hostnames are verified.
- `SCHEDULER_PROJECT_REF`: Config, `ddjfwiaifkpmlnyrsxnx`.
- `SCHEDULER_INTERNAL_SECRET`: Secret, at least 32 random characters, identical to
  the website gateway setting. Do not prefix it with `VITE_`.

Apply the checked-in migration through Supabase before using the backend.
Production requests never create or modify schema automatically. The protected
`/api/health` checks actual access to both scheduling tables. Anonymous requests
return 403, including health and downloads.

The runtime includes Supabase's public Root 2021 CA in
`services/scheduler/certs/supabase-root-2021.crt`. The staging script copies it
alongside the Python package. `sslmode=verify-full` verifies the certificate chain
and the original database/pooler hostname; a public Mozilla trust bundle alone
does not trust Supabase's private database CA. The downloaded certificate's
SHA-256 fingerprint is
`807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa`.
Source: `https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt`.
Connection diagnostics log only fixed failure categories, never the connection
string, password or raw database exception.

## Connect the website

Set server-only `SCHEDULER_URL=https://sncs-python-scheduler.vercel.app` and the
same `SCHEDULER_INTERNAL_SECRET` on the website's Production environment. Keep
its existing Supabase public settings and exact `APP_ORIGIN`. Rebuild the website
from the reviewed scheduling commit. A direct visit to the Python URL is not a
staff login page: use the website's `/login` and Academic Coordinator dashboard.

Synchronous generation is capped at 240 seconds to leave time for authentication,
database writes and the response within the Vercel function's 300-second limit.
The existing revision checks and publication verification remain in effect;
PostgreSQL serializes edits/publications with a transaction-scoped advisory lock.
New saves, runs and publications commit atomically. Generation does not hold a
database connection while the solver runs. Durable background jobs remain future
work; timing out an HTTP request does not promise a completed schedule.

## Verification

Run `pnpm test:scheduler` and `pnpm test:scheduler-gateway`. Hosted smoke checks
must also verify real PostgreSQL save/read, stale revision rejection, frozen
input snapshots, real-load generation, export, and trial publication rejection.
Keep credentials and real teacher files out of Git and logs.
