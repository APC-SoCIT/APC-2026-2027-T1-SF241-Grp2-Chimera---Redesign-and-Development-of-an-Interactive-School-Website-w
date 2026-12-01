# Sprint 3 fictional acceptance dataset — 30 November 2026

**Review rejected:** The user rejected this sample for class holes. This document remains historical evidence for the former scope. Current implementation and evidence are in `sprint3-gapfree-revision-20261130.md`; the affected generation work was reopened and no revised timetable approval is claimed.

## Environment and scope

The current Python scheduling implementation was exercised with real local Supabase Auth sessions and a separate local Postgres database. No production account, teacher registry, term or published school schedule was changed. The website uses the existing Express authorization gateway; Python uses the existing hosted request handler, Postgres publication rules, independent verifier and Teacher RPC migrations. A test-only connection adapter connects to loopback Postgres without changing production TLS/project validation.

Source baseline: `83d64dcde4ee518195cadd8e8d7fde63b12ab1f0`, merged through PR #54 into main (`bb473cb5794b15dbda363f41915685751b36e15b`). Local branch: `feat/pb-02-acceptance-data`. Its browser configuration change permits loopback Supabase only during development; six tests verify the boundary. It is not a production deployment or a change to the parked Express/WASM scheduler branch.

## Dataset and account checks

- 15 fictional staff logins: Academic Coordinator, Admin, Registrar, 11 assigned Teachers and one unlinked Teacher.
- 6 sections, Grades 7–12; 7 subjects; 42 loads and independent curriculum requirements.
- 126 requested meetings, 7,110 teaching minutes; each section receives 21 meetings and 1,185 minutes.
- Four bell/release groups, 49 class slots, 8 rooms including shared Computer/TLE labs, 2 fixed lab meetings and 2 unavailable-time records.
- Adviser routines, recess, lunch and dismissal are included separately from teaching minutes. Weekly teacher limits are test values of 2,400 minutes, not a new approved school policy.
- The initial seven-Teacher staffing arrangement was infeasible. Assigning four additional fictional SHS core-subject Teachers made all 126 meetings feasible; no demand was removed.

Passwords were created using Supabase Auth, not SQL writes to `auth.users`. Additional Teacher accounts were provisioned through the existing `/api/staff/accounts` endpoint. Credentials are stored in a private local file outside Git and Jira.

## Positive checks

1. Valid Excel preview and save preserve all 42 records; manual entry uses the same canonical rules and persists a valid load.
2. Explicit Teacher-account links persist atomically. A linked Teacher sees no classes before publication; the unlinked account has an explicit empty state.
3. Generation produces 126 independently verified OPTIMAL meetings and records the actual authenticated Coordinator UUID. Total duration is 7,110 minutes.
4. Authorized publication succeeds. Eleven actual Teacher Auth sessions return exactly their own published meetings, room details and relevant adviser duties.
5. A new draft does not replace a publication. Publishing the reviewed replacement supersedes the old version atomically and leaves exactly one publication for the term.
6. Workload warnings alone allow a complete draft. The stricter publication check still rejects unapproved overloads.
7. CSV/JSON readback preserves the frozen result, rooms and fixed-meeting indicators.

## Negative checks

- Invalid workbook Teacher reference: HTTP 422 with physical source-row guidance; no new workspace or partial import.
- Saving an invalid imported record: HTTP 422; saved revision/data unchanged.
- Fractional manual meeting count: HTTP 422 with field feedback; prior revision unchanged.
- Missing references, invalid bell interval, fixed lab conflict, post-17:00 class and unconfirmed elementary availability: affected records reported; readiness fails.
- Stale generation: HTTP 409. Stale publication: HTTP 409, preserving the prior published version.
- No available Teacher time: failed `INVALID_INPUT` run; existing publication preserved.
- Unapproved workload publication: HTTP 400, preserving the prior publication.
- Anonymous scheduler: HTTP 401. Teacher, Registrar and Admin scheduler operations: HTTP 403.
- Teacher requests for full published/draft/export data and a forged Coordinator header: HTTP 403. Another-Teacher RPC parameter and non-Teacher schedule RPC calls are rejected.

All 26 authenticated acceptance groups passed. Earlier production and clean-main SC-80 retests remain linked in Jira; these new tests add isolated complete publication and Teacher-login coverage.

## Browser checks

The signed-in QA Coordinator ran checks, generated and published **6ad377bd41d847cc890da0a155ae044c** through the actual UI. All six class selectors and all eleven Teacher selectors render the frozen publication. Each class has 21 meetings and 1,185 minutes.

Teacher Elena's browser shows 11 own meetings, 10.8 teaching hours, 20 adviser duties and the fixed Computer Lab session. Teacher Ben's separate login shows 17 own meetings, 15.8 teaching hours and 20 adviser duties; Elena's Computer classes are absent. The unlinked Teacher sees the account-link empty state. A Teacher opening the Coordinator URL is redirected to login. An invalid password displays a clear sign-in failure. No browser console errors were recorded at final inspection.

Screenshots and eight browser-check results are in the local output pack and attached to Jira. Screenshots retain the actual narrow app viewport; the weekly grid supports horizontal scrolling.

## Build and automated checks

- Website tests: **443 passed** across 46 files, including six loopback configuration cases.
- Fresh clean-main checkout at `bb473cb5794b15dbda363f41915685751b36e15b`: **107 Python tests passed**; working tree remained clean. This satisfies SC-80's clean-checkout retest condition without relying only on the local acceptance branch.
- Production build/typechecks: passed; ten public pages prerendered.
- Focused ESLint on changed configuration/tests: passed.
- The six configuration cases passed again after correcting a test-only protected-property access caught by TypeScript.
- Both printable HTML exports passed DOM/script checks: six class sheets and eleven Teacher sheets, hydrated day/time layout, zero script errors. The final workbook's cached formulas and 42 load records match the frozen publication; credentials were absent from the output text files.

## Deliverables and local demonstration

Local website: `http://127.0.0.1:5184/academic-coordinator`.

The output pack is `outputs/scheduling-acceptance-20261130/` in the workspace root, outside this checkout. It contains:

- `teacher-load-acceptance.xlsx`: 12 tabs, including the original six supported import sheets and documented additional manual settings.
- `invalid-teacher-reference.xlsx`: deliberate invalid-import sample.
- `inputs.json`: exact final published inputs; `published-version.json` includes the immutable inputs and result.
- `all-class-schedules.html`, `all-teacher-schedules.html`, and `published-schedule.csv`.
- Seven JSON negative variants, the dataset manifest, account identities without passwords, 26-group results and browser evidence.

The Excel importer reads the original six input sheets. Rooms, fixed meetings, school-day plans, availability confirmation and account links must still be explicitly configured; the extra tabs document these settings and are not silently imported. The delivered final workbook/JSON use the Tuesday Computer Lab reservation shown in the final publication. The replacement test moved that reservation from Monday to Tuesday without changing teaching demand.

Local private credentials: `.local/scheduling-acceptance-20261130/TEST-ACCOUNTS-PRIVATE.txt` in the workspace root. Do not upload or commit this file. The loopback services and Docker QA containers must remain running for interactive testing. Stop only these QA services after the review; production is independent.

## DoD and outstanding decisions

SC-80 was moved to Done after its direct acceptance checks passed. SC-8 has complete functional evidence; its Teacher-view subtasks SC-29 and SC-32 belong to Gian Mandac and remain for that owner's review. Their statuses were not changed. SC-28 and SC-77 now have positive and negative complete authenticated sample checks; their existing Review checkboxes still require a reviewer to confirm these results. Test generation/publication does not constitute school timetable approval.

Central Jira evidence: https://milesangelo77.atlassian.net/browse/SC-9?focusedCommentId=10168. SC-8 evidence: comment 10169. SC-80 retest: comment 10170. SC-28: comment 10171. SC-77: comment 10172. The central comment includes the final workbook, five screenshots, API-group results and browser results; no credentials were attached.

SC-25/SC-43 still require the school's hard-constraint checklist. SC-64/SC-76 explicitly require school confirmation of the workload threshold and operating rules. SC-63 still refers to the school's existing timetable sign-off. These requirements cannot be manufactured by generating fictional data. The complete software checks are documented without changing those acceptance criteria.

The proposed no-hole, revised half-day and subject-distribution changes and the Express/WASM rewrite remain excluded from this acceptance run and unmerged.
