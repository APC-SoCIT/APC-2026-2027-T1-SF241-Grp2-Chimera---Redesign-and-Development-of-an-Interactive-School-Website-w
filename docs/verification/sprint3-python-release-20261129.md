# Sprint 3 scheduling release verification — 29 November 2026

## Current Python production repair

PR #50 merged to main at `3612f2a`. The staged build
`dpl_G7YLdQZXhm5bvE7L6VFaA9hbEtz2` was promoted and retested on
`https://sncs-python-scheduler.vercel.app`.

- Positive: valid workbook save/read, 12-meeting generation, immutable run readback,
  CSV export and Supabase health passed.
- Negative: invalid imported teacher reference returned 422 and preserved the
  saved revision/data; stale writes returned 409; direct unauthenticated requests
  returned 403; unconfirmed publication was rejected.
- Workload excess remained a visible readiness warning. Jira SC-80 comment 10148
  records this production retest and supersedes the earlier deployment failures.

## Rooms, actor audit and Teacher integration

PR #51 contains the Python acceptance work, independently of the parked
Express/WASM checkpoint. Runtime source commit: `9b9f06f`.

- Python: 107 tests passed, including room eligibility/overlap, exact fixed-lab
  placement, insufficient-room infeasibility without partial output, actor
  persistence, explicit account linking, rollback and publication policy.
- Timetable/portal JavaScript: 8 passed. Real Python gateway integration: 1 passed.
- Website: 426 tests passed across 44 files. Production build passed and
  prerendered 10 public pages. Lint: zero errors, existing warnings.
- PostgreSQL migration/RPC tests verify legacy fallback, each Teacher's own
  frozen published lessons, adviser duties separate from teaching hours,
  draft/trial hiding and denial of non-Teacher roles and direct private reads.

Additive migration `20261129141242_scheduler_audit_and_teacher_publication.sql`
was applied to the existing SNCS Supabase project. Authenticated browser roles
cannot read private runs; anonymous callers cannot execute the Teacher RPC.
No school timetable was published and no login account or role was changed.

Staged Production builds:

- Python: `dpl_AXSiFUJoBTQwxBXe2qSzHWeUQ6hA`.
- Website: `dpl_99BjfMn8PcVAq1aqJQfQFPwiSQes`.

Hosted positive/negative checks passed for room-aware 12-meeting generation,
fixed lab retention, shared-room overlaps, missing-lab diagnostics, actor
requirements/persistence, invalid account rollback, trial account-link rejection,
publication rejection while authority is unset, excess-workload draft generation,
and CSV room/fixed fields. These direct internal API checks use a clearly
fictional QA harness actor; they do not establish real browser account identity.

The available client-load trial generated 933 verified meetings (FEASIBLE),
all ending by 17:00, with its original frozen trial input preserved. This uses
previously authorized provisional full-day times/rules, not school approval and
not the newer half-day/no-hole rules. Provisional publication was rejected.

The staged website returned 200 for public/login/admissions and enrollment config,
contained the expected public Supabase configuration and no server-secret pattern
in the inspected assets, served room/account controls and returned 401 for an
unauthenticated scheduling API request. These checks do not establish an ordinary
Teacher browser login or a real school publication.

## Remaining Definition of Done requirements

1. Confirm whether the school authorizes Academic Coordinator or Admin to publish.
   Publishing remains disabled. The implemented coordinator path accepts only
   `academic_coordinator`; an Admin choice needs its own review workflow and tests.
2. Link the real school teachers explicitly to their existing active Teacher
   accounts. At inspection the school registry had zero terms/teachers and only
   two active Teacher accounts. The Admin must supply the real missing accounts;
   names are not guessed and roles are not changed by scheduling.
3. Obtain school-confirmed rooms, bell times, availability, curriculum and rules;
   generate a new school-confirmed version and conduct the real Teacher login /
   publish acceptance demonstration after authority is settled.
4. Obtain the independent reviewer confirmation required by the Jira subtask DoD.
   Automated tests and a code merge do not substitute for that review. Do not
   mark all Sprint 3 work Done while these acceptance requirements remain.

The Express rewrite and newly requested no-hole/half-day/break/distribution rules
remain parked and are not part of these releases.
