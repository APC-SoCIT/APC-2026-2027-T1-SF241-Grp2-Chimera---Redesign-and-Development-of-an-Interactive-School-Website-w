# Sprint 3 scheduling acceptance evidence — 29 November 2026

Owner: Miles Angelo. Scope: 9 directly assigned active-sprint issues and their
6 assigned implementation subtasks. SC-7 / SC-33 / SC-34 are Sprint 4 and are
excluded from this Sprint 3 closeout. This report records results; it does not
replace acceptance criteria, school approval or reviewer sign-off.

## Builds and environments

| Environment | Identity | Evidence limits |
| --- | --- | --- |
| Clean GitHub main | `2f4b302875d6b45de87fed18c3c3d180615f4ee8` | Detached checkout; locked dependencies installed; no source changes |
| Live website | `https://project-csxv9.vercel.app`, deployment `dpl_5d4k3mJF8H81XaxsDXq1bgRSxvzi` | Actual authorized Academic Coordinator browser session |
| Live Python service | `https://sncs-python-scheduler.vercel.app`, deployment `dpl_B7pW3UtQxgGbYcoGzzwXZgmzVArq` | Protected service credential; real Supabase persistence; older scheduling core than current main |
| Supabase | `ddjfwiaifkpmlnyrsxnx` | Coordinator snapshots use private `sncs_scheduler` tables; Teacher RPC reads public scheduling tables |
| Parked checkpoint | `feat/pb-02-scheduling-backend-checkpoint` | Includes an integrated Express/WASM prototype; not the production application or clean-main test target |

Test fixtures use fictional teachers and isolated local databases or clearly
labeled hosted QA periods. No school timetable was published. The live invalid
import experiment's synthetic working copy was restored after the failed check.
Original client files, ordinary staff accounts and existing school periods were
not changed.

## Automated checks on clean main

| Command | Actual result |
| --- | --- |
| `pnpm test` | 423 passed across 44 files |
| `pnpm test:scheduler` | 88 Python and 8 JavaScript checks passed |
| `pnpm test:scheduler-gateway` | 1 integration test passed; real Python with synthetic Auth fixture |
| Total automated checks | **520 passed** |
| `pnpm build` | Type checks, client/server builds and prerender of 10 public pages passed |
| `pnpm lint` | 0 errors; 214 warnings |

The 349-test checkpoint run and earlier November 24 results are separate runs;
they are not added to the above total. PGlite migration and mocked browser tests
are not represented as a real ordinary Teacher sign-in.

## Positive checks

| ID | Steps and expected result | Actual result / environment |
| --- | --- | --- |
| INPUT-P01 | Enter/edit a valid manual load and reopen it; preserve identity, frequency and availability | PASS in clean-main manual-load/API tests; current live browser saved a fictional period |
| IMPORT-P01 | Import the agreed synthetic workbook; preview performs no save; explicit save retains load and availability together | PASS on clean main, including atomic save/readback |
| VALID-P01 | Validate a complete current dataset; readiness passes | PASS in clean main and signed-in production browser |
| VALID-P02 | Exceed the configured teaching-load limit; show WORKLOAD as a warning, allow an otherwise valid draft | PASS on clean main; **FAIL on live Python**, which still returns WORKLOAD in errors |
| SOLVE-P01 | Generate and independently verify exact meetings, durations, teacher/section/strand overlap, breaks and availability | PASS on clean main and live browser: 12 meetings, OPTIMAL, version `bfb3fa7bc8a347d9a89f597a0d1255a9` |
| STORE-P01 | Save/read inputs, reopen the frozen draft and retain its exact input snapshot | PASS with real hosted Supabase and signed-in coordinator browser |
| VIEW-P01 | Switch a saved draft between class and teacher views; both project the same meetings | PASS in the live coordinator browser; screenshots show fictional data and DRAFT labels |
| EXPORT-P01 | Request authenticated CSV and verify rows | PASS in hosted service smoke checks. Signed-in website export returned HTTP 200; automation did not independently confirm the downloaded browser file |
| CLIENT-P01 | Generate the available client-load trial without dropping required meetings | PASS on November 26: 933 meetings, FEASIBLE, no lesson after 17:00. Provisional full-day rules; not an approved school timetable |
| TEACH-P01 | Link a signed-in teacher, return only that teacher's published entries, render rooms/labs and read-only UI | PASS in clean-main SQL migration fixtures and component tests; live ordinary Teacher/publication integration remains pending |

The live coordinator test period is
`DEMO - Live coordinator verification - 2026-11-29`. Its saved draft was read
back both through the browser and from the intended database. No publication
was made.

## Negative checks

| ID | Steps and expected result | Actual result / environment |
| --- | --- | --- |
| IMPORT-N01 | Unknown teacher or editable formula in workbook; HTTP 422 with Teaching Loads row 2 and teacher/n60 field; no workspace created | PASS on clean main |
| IMPORT-N02 | Save an invalid edit of a valid imported copy; reject it and preserve previous data/revision | PASS on clean main; **FAIL live**: HTTP 200, changed data/revision. Synthetic baseline subsequently restored |
| MANUAL-N01 | Missing required fields, bad counts, duplicate class or wrong grade; reject with field feedback and preserve saved data | PASS in clean-main manual/API tests; missing-field browser evidence remains in the earlier Jira QA comments |
| VALID-N01 | Missing teacher/section, malformed time, bell overlap, unavailable teacher or changed inputs; actionable errors/current readiness required | PASS in applicable clean-main tests. Fixed lab/room cases are not implemented |
| SOLVE-N01 | Deliberate teacher shortage at the same clock time; INFEASIBLE with no successful partial timetable | PASS in clean-main solver tests; earlier synthetic screenshot remains attached |
| SOLVE-N02 | Zero solver search budget; UNKNOWN rather than a false infeasibility claim | PASS at solver/store layer; not a production HTTP timeout test |
| STORE-N01 | Submit stale revision; HTTP 409 and unchanged saved version | PASS locally and in live hosted checks |
| AUTH-N01 | Anonymous/invalid session, Teacher/Registrar calling coordinator routes, foreign origin or arbitrary proxy target | PASS in clean-main gateway/access tests. Live anonymous/invalid website sessions return 401; direct unauthenticated Python requests return 403 |
| PUBLISH-N01 | Unconfirmed or provisional trial draft; publication denied | PASS in clean main and hosted checks; live UI's unconfirmed draft publish button remained disabled |
| PUBLISH-N02 | Changed/tampered/failed draft; previous publication retained and successful publication replacement atomic | PASS in isolated local synthetic publication tests. School-authorized live publishing role has not been confirmed/tested |
| TEACH-N01 | Teacher A attempts Teacher B/draft/full data; anonymous/unlinked/non-Teacher/direct-table access | Ownership, published-only filtering, empty states and role/table denial PASS in clean-main SQL/UI fixtures. A live ordinary Teacher account check remains pending |

## Required closeout tests by issue

| Issues | Evidence now available | Remaining acceptance work / exact retest |
| --- | --- | --- |
| SC-43 / SC-25 | Canonical schema, bell/availability validation and coordinator role gates | Supply approved constraints plus room/Computer/TLE lab/fixed-class support. Valid fixed lab fixture must save; inverted times, teacher/section/lab collisions must identify the exact record and reject it |
| SC-61 / SC-26 | Valid manual/import and all clean-main import rejection tests pass; real coordinator save works | Release the main import fix to the hosted Python adapter, then repeat IMPORT-N01/N02 through the coordinator portal: 422, exact row/field, zero partial commit, unchanged saved revision/data |
| SC-62 / SC-27 | CP-SAT, exact counts, versioned draft, actual coordinator generation and real persistence pass | Add/verify room and fixed-lab constraints; store acting account with each run. Verify known room/lab collision cannot be returned as a successful draft; confirm acting account against signed-in coordinator |
| SC-63 / SC-28 | Draft save/reopen and invalid/unconfirmed publication safeguards | Record the school's publication role and existing sign-off, test publish as that role, deny unauthorized role, then verify atomic replacement and teacher-visible publication without exposing drafts |
| SC-64 / SC-76 | Current validation, actionable missing-record/time errors and local workload-warning fix | Release/retest VALID-P02 on hosting, confirm school threshold, and implement/test lab/room/fixed-meeting validation |
| SC-65 / SC-77 | Coordinator's draft teacher/class projections pass in live browser | Test a published sample with room/lab details, filtering across all teacher/section meetings and ordinary Teacher denial. Draft screenshots do not prove published-view acceptance |
| SC-8 | Teacher page, ownership/published-only RPC and UI/SQL access tests now exist and pass on main; RPC exists in live DB | Test ordinary Teacher sign-in against a linked published fixture and Teacher B denial. Demonstrate coordinator publication reaches the public tables used by `get_teacher_schedule()`. The private Python snapshot store does not currently establish that end-to-end bridge |
| SC-80 | PR #39 fix and its three focused HTTP regression tests pass on clean current main | Code acceptance is supported for reviewer assessment. Production release is still behind: repeat live import preservation and non-blocking warning tests after deploying the fixes; do not describe the live bug as resolved yet |
| SC-9 | Combined PB-02 implementation/deployment evidence is linked | Closeout requires its same-owner children to meet their linked story criteria and reviewer requirements; partial demonstrations do not complete the rollup |

For each remaining test, record the tested build, fixture, expected/actual
result, pass/fail, screenshot or safe log, and reviewer. The current subtask DoD
explicitly requires a reviewer to confirm results and acceptance-blocking issues
to be closed before Done. Reviewer checkboxes are not checked by this report.

## Publication integration detail

The deployed `public.get_teacher_schedule()` uses the signed-in account's linked
`public.teachers` record and published `public.schedule_runs` / `schedule_entries`.
The hosted coordinator service persists snapshots in private
`sncs_scheduler.workspaces` / `runs`. Component tests of each side do not prove a
publication written by the coordinator service is visible to ordinary teachers.
Verify or implement this bridge before claiming the complete publication flow.

## Scope held for later

No internal class gaps, revised 30/40-minute breaks, half-day SHS windows and
subject-specific distribution remain parked pending clarification. They were
not silently added to or removed from Jira acceptance criteria during this QA.
No issues were transitioned, no school approval was invented, and no main merge
or deployment was performed by this documentation pass.

## Evidence references

- [Current implementation main](https://github.com/APC-SoCIT/APC-2026-2027-T1-SF241-Grp2-Chimera---Redesign-and-Development-of-an-Interactive-School-Website-w/tree/2f4b302875d6b45de87fed18c3c3d180615f4ee8)
- [Scheduling workbench PR #38](https://github.com/APC-SoCIT/APC-2026-2027-T1-SF241-Grp2-Chimera---Redesign-and-Development-of-an-Interactive-School-Website-w/pull/38)
- [Import/workload fix PR #39](https://github.com/APC-SoCIT/APC-2026-2027-T1-SF241-Grp2-Chimera---Redesign-and-Development-of-an-Interactive-School-Website-w/pull/39)
- [SC-80 code verification and production retest](https://milesangelo77.atlassian.net/browse/SC-80)
- Synthetic live class and teacher screenshots are attached to the corresponding Jira evidence comments.
- Raw logs and fixture files remain local under `.local/sprint3-jira-20261129`; no secrets, client workbook, database dump or teacher data were uploaded.
