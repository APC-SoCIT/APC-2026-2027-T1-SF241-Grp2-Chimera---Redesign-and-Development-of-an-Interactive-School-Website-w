# Gap-free class timetable revision — 30 November 2026

The user rejected the previous fictional sample because it had vacant periods between subjects. The user then confirmed that a section may finish earlier after its last lesson. The earlier acceptance run is historical evidence for its former scope, not approval of a timetable with holes.

## Current rule

- Each section/strand cohort's teaching day uses its configured first class period and has no vacant time before a later lesson.
- Explicit recess, lunch and school activities may separate lessons. Missing bell rows and uncovered clock intervals do not count as breaks.
- Earlier teaching finishes and Teacher free periods are allowed. No extra subjects or filler lessons are invented.
- The weekly curriculum, Teacher assignments, room/fixed-meeting rules, availability and 17:00 cutoff remain hard requirements. If they cannot all be met, generation fails or reports an inconclusive search rather than dropping demand.

The solver enforces one occupied class block per cohort/day. The plain-Python verifier independently scans actual clock intervals and rechecks saved drafts and every publication request. Existing published versions remain visible in both portals until a replacement is published. Older drafts with gaps must be regenerated before publication.

The website displays the class-continuity rule when the connected Python scheduler reports support through its catalog. This lets the website and Python service roll out independently. Verify the rule on the hosted scheduler with a forced-gap input after releasing both builds.

Teaching-day balance is a preference after the hard constraints, without inventing an approved minimum daily workload. The returned feasible timetable is complete, but its balance is not proven optimal within the search limit.

## Inputs and exact result

Local branch: `feat/pb-02-gap-free-class-schedules`. The Python rewrite to Express/WASM remains parked. Nothing from this revision has been merged or deployed to production.

The revised fictional fixture preserves all 42 original load records and 42 curriculum requirements: **126 meetings and 7,110 teaching minutes**, with 21 meetings and 1,185 minutes per section. It preserves all 11 assigned Teachers, rooms and unavailable-time records. Only provisional bell/day-plan times and the fixed Computer session were revised. The fixed Computer session is now Tuesday 07:30–08:30; the TLE reservation remains Tuesday 07:30–08:30 in a different lab and section.

The credential-free, unlinked input fixture is included at `services/scheduler/fixtures/gapfree-acceptance.json` for reproduction. It contains fictional names and codes, no Auth credentials or school account IDs. The complete local output retains the explicit QA account links needed for browser testing.

The provisional bells now offer both 60- and 45-minute periods each weekday, aligned with the declared breaks. Recess remains 30 minutes, lunch 40 minutes, and all configured dismissal supervision finishes by 17:00. These are fictional test settings, not approval of the school's revised real loads, half-day policy or operating times.

Verified local test publication: **cac95bef21fb44b0868d1a7b0d1be9bf**. It is a QA publication for exercising Teacher access, not a school timetable approved by the user.

## Positive checks

- Authenticated Coordinator API generation/publication placed all 126 meetings with zero independent-verifier errors.
- A separate JavaScript interval check verified all **30 section-days**, preserving configured starts and zero internal gaps.
- Browser DOM checks independently verified all 30 rendered section-days. Every class view has the same frozen source version and 21 required meetings.
- All 11 assigned Teacher Auth sessions returned exactly their own revised published meetings. The actual Teacher browser shows the revised period, fixed Computer Lab and own assignments.
- The new 12-tab workbook contains the exact published loads and additional documented manual settings. CSV, complete version JSON and printable Teacher/class HTML exports use that same version.

## Negative checks

Fourteen focused Python cases cover forced holes, unconfigured clock gaps, 10-minute gaps before a break, leading holes, real recess/day-plan breaks, earlier finish, Teacher free periods, per-strand gaps, common lessons, unconfigured weekdays and publication/history protection.

In the real local Postgres/gateway path, a deliberately tampered draft had only one invalid condition: **Grade 11 STEM, Monday 08:00–09:00 vacant**. The draft retained `verified=true` and the original input hash. Publication returned HTTP 400 with the exact gap; the valid publication remained unchanged. This proves that a result flag does not bypass independent revalidation.

## Automated and packaging checks

- **121 Python tests passed.** Two existing adviser fixtures were updated to provide a genuine first-period curriculum lesson while their other teacher was committed; their original adviser-conflict assertions remain.
- **444 website tests passed**, including the new published-policy-error case. The focused gateway/workspace subset has 24 passing cases.
- **8 timetable/portal JavaScript checks passed.** Production build/typechecks passed with ten public pages prerendered.
- The deployment staging manifest includes the new `class_continuity.py` module. This is packaging preparation, not a deployment.

One sandboxed HTTP test initially encountered Windows connection-aborted behavior; the complete final suite passed with normal loopback networking. The final results above are the passing run.

## Demo and review

Open `http://127.0.0.1:5184/academic-coordinator`, choose **QA Gap-free acceptance 2026-11-30 LOCAL ONLY**, and open Published timetable. The browser is left on this view. Earlier teaching finishes are permitted by the user's decision; no internal vacant periods are accepted.

The review pack is at `outputs/scheduling-gapfree-20261130/` in the workspace root. The older `scheduling-acceptance-20261130` pack is explicitly rejected history. Credentials remain in the separate private local account file; none are in Jira or the workbook.

SC-62/SC-27 were reopened for the added hard constraint. SC-28/SC-77 and their parent acceptance remain open for review. SC-80 stays Done because the separate import/workload bug remains fixed. Do not infer acceptance of the revised timetable from automated test success.
