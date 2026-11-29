import {
  adviserIds, days, groups, InputError, isObject, message, minute, overlaps, text, tuple,
  type Block, type Dataset, type Interval, type Model, type RecordIssue, type Row,
} from './input.js';

const schoolCutoff = 17 * 60;

export function cutoffViolations(data: Dataset) {
  const violations: { message: string; table: string; row: Row; field: string }[] = [];
  for (const [table, field] of [['bells', 'end'], ['day_plans', 'dismissal_end']] as const) {
    for (const row of Array.isArray(data[table]) ? data[table] : []) {
      if (!isObject(row)) continue;
      let end: number;
      try { end = minute(row[field]); }
      catch { continue; }
      if (end > schoolCutoff) {
        const label = row.label || 'Dismissal supervision';
        violations.push({ table, row, field, message: `Group ${row.group ?? 'unknown'}: ${label} ends at ${row[field]}. All classes, breaks and dismissal supervision must finish by 5:00 PM.` });
      }
    }
  }
  return violations;
}

export function coordinatorStartingTimes(): Row[] {
  return [
    ['7-8', '07:00', '07:30'], ['9-10', '07:00', '07:30'], ['11', '06:30', '07:00'], ['12', '12:30', '13:00'],
  ].map(([group, arrival, morning_end]) => ({
    group, days: 'Mon-Fri', arrival, morning_end, recess_start: '', recess_end: '', lunch: 'unconfirmed',
    lunch_start: '', lunch_end: '', dismissal_start: '', dismissal_end: '',
  }));
}

type Window = [kind: string, start: number, end: number];
type DayPlan = { group: string; day: Interval['day']; morningEnd: number; dismissalStart: number; windows: Window[] };
type Release = Interval & { group: string; kind: string };

function parsePlan(row: Row) {
  if (row.lunch !== 'yes' && row.lunch !== 'no') throw new InputError('Confirm whether this group has a lunch break.');
  if (row.lunch === 'no' && (row.lunch_start || row.lunch_end)) throw new InputError('Clear lunch times or choose Yes for lunch.');
  const read = (key: string) => {
    try { return minute(row[key]); }
    catch { throw new InputError(key[0].toUpperCase() + key.slice(1).replaceAll('_', ' ') + ': enter the actual time.'); }
  };
  const arrival = read('arrival');
  const morningEnd = read('morning_end');
  const recessStart = read('recess_start');
  const recessEnd = read('recess_end');
  const dismissalStart = read('dismissal_start');
  const dismissalEnd = read('dismissal_end');
  if (!(arrival < morningEnd && morningEnd < dismissalStart && dismissalStart < dismissalEnd)) {
    throw new InputError('Arrival, end of morning routines, dismissal and end of supervision must be in that order.');
  }
  const windows: Window[] = [
    ['Morning routines', arrival, morningEnd], ['Recess', recessStart, recessEnd], ['Dismissal', dismissalStart, dismissalEnd],
  ];
  if (row.lunch === 'yes') windows.push(['Lunch', read('lunch_start'), read('lunch_end')]);
  for (const [kind, start, end] of windows) {
    if (start >= end || start < arrival || end > dismissalEnd) {
      throw new InputError(`${kind}: the end must follow the start, within the school day.`);
    }
  }
  windows.forEach(([, start, end], index) => {
    if (windows.slice(index + 1).some(([, a, b]) => start < b && a < end)) {
      throw new InputError('Morning routines, breaks and dismissal must not overlap.');
    }
  });
  return { morningEnd, dismissalStart, windows };
}

export function prepareSchoolDays(data: Dataset, model: Model, issue: RecordIssue): void {
  if (!data.day_plans?.length) return;
  const byDay = new Map<string, DayPlan>();
  const activeGroups = new Set(Array.from(model.sections.values(), section => section.group));
  data.day_plans.forEach((source, index) => {
    const row: Row = { ...source, _row: source._row === undefined ? index + 1 : source._row };
    const group = text(row.group);
    try {
      if (typeof row.group !== 'string' || !groups.includes(row.group)) throw new InputError('Choose Grades 7–8, Grades 9–10, Grade 11 or Grade 12.');
      if (!activeGroups.has(group)) {
        issue('UNUSED_GROUP', `Group ${group}: settings retained for later; no active sections use this group.`, 'day_plans', row, '', true);
        return;
      }
      const activeDays = days(row.days);
      const windows = parsePlan(row);
      for (const day of activeDays) {
        const key = tuple(group, day);
        if (byDay.has(key)) issue('DAY_PLAN', `${group} ${day}: two school-day settings cover the same day.`, 'day_plans', row);
        else byDay.set(key, { group, day, ...windows });
      }
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      issue('DAY_PLAN', `Group ${row.group ?? 'unknown'}: ${message(error)}`, 'day_plans', row);
    }
  });
  const releases: Release[] = [];
  for (const plan of byDay.values()) {
    for (const [kind, start, end] of plan.windows) {
      if (kind !== 'Morning routines') releases.push({ day: plan.day, group: plan.group, kind, start, end });
    }
  }
  for (let i = 0; i < releases.length; i++) {
    const a = releases[i];
    for (const b of releases.slice(i + 1)) {
      if (a.group !== b.group && overlaps(a, b) && (a.kind === 'Dismissal') === (b.kind === 'Dismissal')) {
        issue('STAGGER', `${a.day}: ${a.group} ${a.kind} overlaps ${b.group} ${b.kind}. Stagger different groups.`, 'day_plans');
      }
    }
  }
  for (const slot of model.slots) {
    const plan = byDay.get(tuple(slot.group, slot.day));
    if (!plan) issue('DAY_PLAN', `${slot.group} ${slot.day}: complete school-day settings for this class day.`, 'day_plans');
    else if (slot.start < plan.morningEnd || slot.end > plan.dismissalStart ||
      plan.windows.some(([, start, end]) => slot.start < end && start < slot.end)) {
      issue('SCHOOL_HOURS', `${slot.group} ${slot.day} ${slot.label ?? 'Class'}: class period is outside teaching hours or overlaps routines, a break or dismissal.`, 'bells', slot);
    }
  }
  const duties: Block[] = [];
  for (const section of model.sections.values()) {
    const advisers = adviserIds(section);
    if (!advisers.length || new Set(advisers).size !== advisers.length || advisers.some(teacher => !model.teachers.has(teacher))) {
      issue('ADVISER', `${section.id}: select its class adviser(s).`, 'sections', section, 'advisers');
      continue;
    }
    for (const plan of byDay.values()) {
      if (plan.group !== section.group) continue;
      for (const [kind, start, end] of plan.windows) {
        const activity = { section: section.id, advisers: advisers.join(','), day: plan.day, kind, start, end };
        model.activities.push(activity);
        for (const teacher of advisers) duties.push({ ...activity, teacher, reason: `${kind} · ${section.id}` });
      }
    }
  }
  duties.forEach((a, i) => {
    for (const b of [...duties.slice(i + 1), ...model.blocks]) {
      if (a.teacher === b.teacher && overlaps(a, b)) {
        issue('ADVISER_CONFLICT', `${model.teachers.get(a.teacher)!.name}: ${a.reason} conflicts with another duty or unavailable time on ${a.day}.`, 'day_plans');
      }
    }
  });
  for (const load of model.loads) {
    const section = model.sections.get(load.section);
    if (section && model.subjects.get(load.subject)?.kind === 'Homeroom' && !adviserIds(section).includes(load.teacher)) {
      issue('HOMEROOM_ADVISER', `${section.id}: homeroom must be assigned to a class adviser.`, 'loads', load, 'teacher');
    }
  }
  model.blocks.push(...duties);
  model.hasDayPlans = byDay.size > 0;
}
