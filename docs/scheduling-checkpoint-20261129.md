# Scheduling checkpoint — 29 November 2026

Branch: `feat/pb-02-scheduling-backend-checkpoint`.

This checkpoint preserves the local Supabase-backed Python hosting work and the
subsequent integrated Express / CP-SAT WebAssembly prototype. It is not approval
to merge or replace the current production architecture.

Production currently uses the existing website coordinator gateway and the
separate `sncs-python-scheduler` Vercel project. Its Supabase CA fix was promoted
on 26 November and its authorized database health check passed again on
29 November. The website's recent main-branch changes must be preserved.

The requested continuous student day, revised break lengths, half-day SHS rules
and subject-specific weekly distribution remain proposed requirements. Exact
SHS windows, affected 225-minute subjects, block adjacency and dismissal policy
still need confirmation; these rules have not been implemented in this checkpoint.

Keep the current deployment operational first. Do not deploy this older website
checkout over current main or merge this checkpoint simply to repair hosting.
Signed-in production verification completed on 29 November using the user's
authorized Academic Coordinator session. The embedded workspace saved a separate
fictional period, passed readiness checks, generated a verified 12-meeting draft,
displayed class and teacher schedules, and reopened the saved version. The live
export request returned HTTP 200; the browser automation did not independently
confirm the downloaded file. Publication stayed disabled for unconfirmed inputs.
No school timetable was published or existing school period changed.

Verification period: `DEMO - Live coordinator verification - 2026-11-29`.
Version: `bfb3fa7bc8a347d9a89f597a0d1255a9`.
Website deployment: `dpl_5d4k3mJF8H81XaxsDXq1bgRSxvzi`.
Python deployment: `dpl_B7pW3UtQxgGbYcoGzzwXZgmzVArq`.

No environment secrets, school input files, local databases or generated
teacher schedules belong in this checkpoint.

Checkpoint validation: 349 website/backend tests passed and `pnpm typecheck`
passed on 29 November. The integrated prototype is retained for later review;
these checks do not approve it for production or establish the new school rules.
