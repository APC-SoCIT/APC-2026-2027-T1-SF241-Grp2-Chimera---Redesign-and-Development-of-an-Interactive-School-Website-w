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

1. Publisher decision resolved on 30 November: the user confirmed Academic
   Coordinator. Production is configured with
   `SCHEDULER_PUBLISHER_ROLE=academic_coordinator`. Timetable input confirmation,
   Teacher-account links and the school’s normal sign-off are still required.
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

## Live completion check — 30 November 2026

PR #52 merged the hosted catalog startup and search-limit correction at
`bafddd5`. Its website build `dpl_HfJ1x3RPMxZeSaC5uUj9BKNpsnTU` was promoted.
Two additional DOM integration tests passed for saved-period startup in hosted
and local modes, bringing the aggregate automated verification to 544 checks.
The build and focused lint passed.

The live signed-in coordinator dashboard was retested after that release:

- Teacher-account choices appear when opening a saved period. No demo teacher
  was linked to a real school account.
- The four-minute hosted choice successfully generated version
  `178a03bc30424b9d99796408e9e1ebc2`: OPTIMAL, 12 verified meetings.
- Both Teacher and class views show the fixed Computer Lab meeting, room names
  and the same frozen version. Desktop screenshots capture all five weekdays.
- The review page displays the generating account. The database audit check on
  the earlier live version `cc0bef1d34f34484bb06660d003a7a27` matched the active
  coordinator's Auth UUID; this was a real gateway request, not the API harness.
- Publish to teachers stays disabled with the explicit pending-authority
  explanation. No school timetable was published.

The final help-text correction targets the review-confirmation checkbox without
changing the weekly-distribution explanation. This does not alter solver rules.
SC-9 comment 10149 contains the earlier room/Teacher/class screenshots; final
results and clearer desktop evidence are added as follow-up Jira comments.
The user subsequently confirmed Academic Coordinator as publisher on 30 November.
Real account/input confirmation, normal school timetable sign-off and independent
review remain outstanding; no demo or trial timetable is approved by that decision.
