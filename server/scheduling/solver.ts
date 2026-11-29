import { isDeepStrictEqual } from 'node:util';
import type { BoolVar, CpResult, IntVar, LinearExpr as Expression } from 'cp-sat-wasm';
import {
  append, classKey, cohorts, compareText, count, daysOfWeek, fingerprint, isObject, meetingTeachers, overlaps, strandOf, tuple,
  type Activity, type Dataset, type Interval, type Load, type Meeting, type Model, type Report, type Row, type Slot,
} from './input.js';
import { validate } from './validation.js';

export const maxSolveSeconds = 60;
const durations = [60, 45] as const;

export type SolveResult = {
  status: string;
  entries: Meeting[];
  report: Report;
  input_hash: string;
  explanation: string[];
  seconds?: number;
  search_workers?: number;
  verified?: boolean;
  activities?: Activity[];
  quality?: { objective: string; extra_same_day_meetings: number; best_bound: number | null; optimal: boolean };
  message?: string;
};

type Assignment = { slot: Slot; choice: BoolVar };

export async function solve(data: Dataset, seconds: number, signal?: AbortSignal): Promise<SolveResult> {
  signal?.throwIfAborted();
  const { report, model } = validate(data);
  const result: SolveResult = { status: 'INVALID_INPUT', entries: [], report, input_hash: fingerprint(data), explanation: [] };
  if (!model) return result;

  const { CpModel, CpSat, LinearExpr, setCloudNoticeEnabled } = await import('cp-sat-wasm');
  setCloudNoticeEnabled(false);
  const cp = new CpModel();
  const workers = model.loads.length >= 100 ? 2 : 1;
  const explain = workers === 1;
  const assumptions = new Map<number, Load>();
  const daysByTeacher = new Map<string, Assignment[]>();
  const daysByCohort = new Map<string, Assignment[]>();
  const coverage = new Map<string, BoolVar[]>();
  const equivalents = new Map<string, { active: BoolVar; rank: Expression }[]>();
  const repeatTerms: IntVar[] = [];
  const selections: (Assignment & { load: Load; section: string; strand: string })[] = [];

  for (const load of model.loads) {
    const active = cp.newBoolVar();
    if (explain) {
      cp.addAssumption(active);
      assumptions.set(active.index, load);
    }
    const assignments: BoolVar[] = [];
    const sections = model.eligibleSections.get(load.id) ?? [];
    for (const section of sections) {
      const assigned: Row = { ...load, section };
      const allocation = cp.newBoolVar();
      const staff = meetingTeachers(assigned, model);
      const sectionCohorts = cohorts(assigned, model);
      const strand = strandOf(assigned, model.subjects);
      assignments.push(allocation);
      append(coverage, classKey(assigned, model.subjects), allocation);
      const perDay = new Map<string, BoolVar[]>();
      for (const duration of durations) {
        const target = duration === 60 ? load.n60 : load.n45;
        const choices: BoolVar[] = [];
        for (const index of target ? model.choices.get(tuple(load.id, section, duration)) ?? [] : []) {
          const slot = model.slots[index];
          const choice = cp.newBoolVar();
          const assignment = { slot, choice };
          selections.push({ ...assignment, load, section, strand });
          choices.push(choice);
          append(perDay, slot.day, choice);
          for (const teacher of staff) append(daysByTeacher, tuple(teacher, slot.day), assignment);
          for (const cohort of sectionCohorts) append(daysByCohort, tuple(section, cohort, slot.day), assignment);
        }
        cp.addEquality(LinearExpr.sum(choices), allocation.times(target));
      }
      for (const choices of perDay.values()) {
        const meetings = LinearExpr.from(LinearExpr.sum(choices));
        cp.add(meetings.le(model.daily));
        if (data.spread_lessons && model.daily > 1) {
          const extra = cp.newIntVar(0, model.daily - 1);
          cp.add(extra.ge(meetings.minus(1)));
          repeatTerms.push(extra);
        }
      }
    }
    cp.addEquality(LinearExpr.sum(assignments), active);
    if (!load.section) {
      const key = tuple(load.teacher, load.subject, strandOf(load, model.subjects), load.n60, load.n45, ...sections);
      const rank = LinearExpr.weightedSum(assignments, assignments.map((_, index) => index + 1));
      append(equivalents, key, { active, rank: LinearExpr.from(rank) });
    }
    if (!explain) cp.addEquality(active, 1);
  }
  for (const values of equivalents.values()) {
    for (let index = 1; index < values.length; index++) {
      const before = values[index - 1];
      const after = values[index];
      cp.add(before.rank.lt(after.rank)).onlyEnforceIf([before.active, after.active]);
    }
  }
  if (model.loads.some(load => !load.section)) {
    for (const requirement of model.requirements) {
      cp.addEquality(LinearExpr.sum(coverage.get(classKey(requirement, model.subjects)) ?? []), 1);
    }
  }
  for (const values of [...daysByTeacher.values(), ...daysByCohort.values()]) {
    for (const start of new Set(values.map(({ slot }) => slot.start))) {
      const concurrent = values.filter(({ slot }) => slot.start <= start && start < slot.end).map(({ choice }) => choice);
      if (concurrent.length > 1) cp.addAtMostOne(concurrent);
    }
  }
  if (data.spread_lessons) cp.minimize(LinearExpr.sum(repeatTerms));

  // The worker uses the local WASM runtime. Bound both native search and worker lifetime.
  const timeout = Math.min(Math.max(0, seconds), maxSolveSeconds);
  const deadline = AbortSignal.timeout((timeout + 10) * 1000);
  const workerSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let answer: CpResult;
  try {
    answer = await CpSat.solve(cp, {
      executor: 'worker', numWorkers: workers, randomSeed: 0, maxTimeInSeconds: timeout, signal: workerSignal,
    });
  } catch (error) {
    if (signal?.aborted || !deadline.aborted) throw error;
    return timedOut({ ...result, status: 'UNKNOWN', seconds: timeout, search_workers: workers });
  }
  result.status = answer.statusName();
  result.seconds = Math.round(answer.wallTime * 1000) / 1000;
  result.search_workers = workers;
  if (answer.hasSolution) {
    const entries = selections.filter(({ choice }) => answer.booleanValue(choice)).map(({ load, section, strand, slot }) => ({
      load: load.id, teacher: load.teacher, subject: load.subject, section, strand,
      day: slot.day, start: slot.start, end: slot.end,
    }));
    entries.sort((a, b) => daysOfWeek.indexOf(a.day) - daysOfWeek.indexOf(b.day) || a.start - b.start ||
      compareText(a.section, b.section) || compareText(a.subject, b.subject));
    const problems = verify(data, entries);
    if (problems.length) return { ...result, status: 'VERIFICATION_FAILED', explanation: problems };
    result.entries = entries;
    result.verified = true;
    result.activities = activitiesFor(model, entries);
    if (data.spread_lessons) {
      const daily = new Map<string, number>();
      for (const entry of entries) count(daily, tuple(entry.load, entry.day));
      const bound = answer.bestObjectiveBound;
      result.quality = {
        objective: 'Reduce extra meetings of the same class on one day',
        extra_same_day_meetings: [...daily.values()].reduce((total, meetings) => total + Math.max(0, meetings - 1), 0),
        best_bound: bound === null ? null : Math.round(bound * 1000) / 1000, optimal: result.status === 'OPTIMAL',
      };
    }
  } else if (result.status === 'INFEASIBLE') {
    const core = explain ? answer.sufficientAssumptionsForInfeasibility() : [];
    for (const index of core) {
      const load = assumptions.get(index);
      if (load) result.explanation.push(`${load.section} / ${load.subject} / ${model.teachers.get(load.teacher)!.name}`);
    }
    result.message = 'No complete schedule satisfies the current rules. ' +
      (result.explanation.length ? 'The listed classes form a sufficient conflict set, not necessarily the smallest one. ' :
        'No smaller conflict set was extracted for this run. ') +
      'Review teacher availability, section counts, periods and daily limits; then revise inputs and regenerate.';
  } else if (result.status === 'UNKNOWN') return timedOut(result);
  else result.message = 'The solver model could not be processed. No schedule was produced.';
  return result;
}

function timedOut(result: SolveResult): SolveResult {
  return { ...result, message: 'The time limit ended without a schedule or proof of impossibility. No classes have been dropped. Retry with more time or review the inputs.' };
}

function activitiesFor(model: Model, entries: Meeting[]): Activity[] {
  const activities = [...model.activities];
  for (const entry of entries) {
    const others = [...meetingTeachers(entry, model)].filter(teacher => teacher !== entry.teacher).sort(compareText);
    if (others.length) activities.push({
      section: entry.section, advisers: others.join(','), day: entry.day, kind: 'Homeroom supervision',
      start: entry.start, end: entry.end, teacher_only: true,
    });
  }
  return activities;
}

// Use the saved input rules and timetable values alone, without trusting CP-SAT's status.
export function verify(data: unknown, entries: unknown, activities?: unknown): string[] {
  const { model } = validate(data);
  if (!model) return ['Inputs no longer validate.'];
  if (!Array.isArray(entries)) return ['Provide a list of meetings.'];
  const errors: string[] = [];
  const loads = new Map(model.loads.map(load => [load.id, load]));
  const totals = new Map<string, number>();
  const daily = new Map<string, number>();
  const allocations = new Map<string, Set<string>>();
  const coverage = new Map<string, Set<string>>();
  const checked: Meeting[] = [];
  const meetingsByTeacher = new Map<string, Meeting[]>();
  const meetingsByCohort = new Map<string, Meeting[]>();
  for (const entry of entries) {
    const load = isObject(entry) && typeof entry.load === 'string' ? loads.get(entry.load) : undefined;
    if (!load) {
      errors.push('Unknown meeting/load.');
      continue;
    }
    if (entry.teacher !== load.teacher || entry.subject !== load.subject || entry.strand !== strandOf(load, model.subjects)) {
      errors.push(`${load.id}: meeting identity changed.`);
      continue;
    }
    if (!model.eligibleSections.get(load.id)?.includes(entry.section)) {
      errors.push(`${load.id}: section is outside eligible curriculum classes.`);
      continue;
    }
    const classes = allocations.get(load.id) ?? new Set<string>();
    classes.add(entry.section);
    allocations.set(load.id, classes);
    const key = classKey({ ...load, section: entry.section }, model.subjects);
    const staff = coverage.get(key) ?? new Set<string>();
    staff.add(load.id);
    coverage.set(key, staff);
    if (!Number.isInteger(entry.start) || !Number.isInteger(entry.end) || !daysOfWeek.includes(entry.day)) {
      errors.push(`${load.id}: invalid meeting time.`);
      continue;
    }
    const meeting = entry as Meeting;
    const duration = meeting.end - meeting.start;
    const permitted = model.choices.get(tuple(load.id, meeting.section, duration)) ?? [];
    if (!permitted.some(index => {
      const slot = model.slots[index];
      return meeting.day === slot.day && meeting.start === slot.start && meeting.end === slot.end;
    })) errors.push(`${load.id}: meeting outside an available class period.`);
    count(totals, tuple(load.id, duration));
    count(daily, tuple(load.id, meeting.day));
    checked.push(meeting);
    for (const teacher of meetingTeachers(meeting, model)) append(meetingsByTeacher, tuple(teacher, meeting.day), meeting);
    for (const cohort of cohorts(meeting, model)) append(meetingsByCohort, tuple(meeting.section, cohort, meeting.day), meeting);
  }
  for (const load of model.loads) {
    if (allocations.get(load.id)?.size !== 1) errors.push(`${load.id}: all weekly meetings must belong to one section.`);
    for (const duration of durations) {
      const expected = duration === 60 ? load.n60 : load.n45;
      if ((totals.get(tuple(load.id, duration)) ?? 0) !== expected) errors.push(`${load.id}: wrong number of ${duration}-minute meetings.`);
    }
    if (daysOfWeek.some(day => (daily.get(tuple(load.id, day)) ?? 0) > model.daily)) errors.push(`${load.id}: daily meeting limit exceeded.`);
  }
  for (const requirement of model.requirements) {
    if (coverage.get(classKey(requirement, model.subjects))?.size !== 1) {
      errors.push(`${requirement.section} / ${requirement.subject}: requires exactly one assigned teacher load.`);
    }
  }
  for (const [key, meetings] of meetingsByTeacher) {
    if (containOverlap(meetings)) errors.push(`Teacher double booking: ${(JSON.parse(key) as string[])[0]}.`);
  }
  for (const [key, meetings] of meetingsByCohort) {
    if (containOverlap(meetings)) errors.push(`Section/strand double booking: ${(JSON.parse(key) as string[])[0]}.`);
  }
  if (activities !== undefined && !isDeepStrictEqual(activities, activitiesFor(model, checked))) {
    errors.push('School-day activities or adviser duties changed.');
  }
  return errors;
}

function containOverlap(intervals: Interval[]): boolean {
  intervals.sort((a, b) => a.start - b.start);
  return intervals.some((interval, index) => index > 0 && overlaps(intervals[index - 1], interval));
}
