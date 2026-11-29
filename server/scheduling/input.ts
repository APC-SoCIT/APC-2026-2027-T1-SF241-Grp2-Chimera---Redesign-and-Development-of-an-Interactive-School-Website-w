import { createHash, randomUUID } from 'node:crypto';

export const daysOfWeek = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export type Day = typeof daysOfWeek[number];
export const groups = ['7-8', '9-10', '11', '12'];
export const tables = ['teachers', 'sections', 'subjects', 'requirements', 'loads', 'bells', 'unavailable'] as const;
type Table = typeof tables[number];
export type Row = Record<string, string | number | boolean | null | undefined>;
export type Dataset = Record<Table, Row[]> & {
  schema_version: 1;
  school_year: string;
  period: string;
  demo: boolean;
  confirmed: boolean;
  max_per_day?: unknown;
  day_plans?: Row[];
  trial?: boolean;
  elementary_after_secondary?: boolean;
  spread_lessons?: boolean;
  source_notes?: string[];
};
export type Teacher = Row & { id: string; name: string; limit: number; extra_minutes: number; approved_overload: number };
export type Section = Row & { id: string; grade: number; group: string };
export type Subject = Row & { id: string; grade: number | 'Any'; kind: string };
export type Requirement = Row & { id: string; subject: string; section: string; n60: number; n45: number };
export type Load = Requirement & { teacher: string };
export type Interval = { day: Day; start: number; end: number };
export type Slot = Row & Interval & { group: string };
export type Block = Row & Interval & { teacher: string };
export type Meeting = Interval & { load: string; teacher: string; subject: string; section: string; strand: string };
export type Activity = Interval & { section: string; advisers: string; kind: string; teacher_only?: boolean };
export type Issue = { code: string; message: string; table: string; row: Row[string]; record: Row[string]; sheet: Row[string]; field: string };
export type Report = {
  errors: Issue[];
  warnings: Issue[];
  capacity: { teacher: string; required: number; allowed: number; remaining: number }[];
  counts: Partial<Record<Table, number>>;
};
export type RecordIssue = (code: string, message: string, table?: string, row?: Row | number, field?: string, warning?: boolean) => void;
export type Model = {
  daily: number;
  teachers: Map<string, Teacher>;
  sections: Map<string, Section>;
  subjects: Map<string, Subject>;
  loads: Load[];
  requirements: Requirement[];
  slots: Slot[];
  blocks: Block[];
  activities: Activity[];
  hasDayPlans: boolean;
  eligibleSections: Map<string, string[]>;
  choices: Map<string, number[]>;
};

export class InputError extends Error {}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function shapeError(value: unknown): string | undefined {
  if (!isObject(value) || value.schema_version !== 1) return 'Provide a schema-version-1 scheduling object.';
  if (typeof value.school_year !== 'string' || typeof value.period !== 'string') return 'School year and period must be text.';
  if (typeof value.demo !== 'boolean' || typeof value.confirmed !== 'boolean') return 'Demo and confirmation flags must be true or false.';
  for (const table of tables) {
    const rows = value[table];
    if (!Array.isArray(rows) || rows.length > 2000) return `${table}: provide a list of at most 2,000 records.`;
    if (!rows.every(simpleRow)) return `${table}: each record must contain simple text, numeric or checkbox fields.`;
  }
  for (const flag of ['trial', 'elementary_after_secondary', 'spread_lessons']) {
    if (Object.hasOwn(value, flag) && typeof value[flag] !== 'boolean') return `${flag}: provide a true/false value.`;
  }
  if (Object.hasOwn(value, 'day_plans')) {
    const plans = value.day_plans;
    if (!Array.isArray(plans) || plans.length > 100 || !plans.every(simpleRow)) {
      return 'day_plans: provide at most 100 records with simple fields.';
    }
  }
}

function simpleRow(value: unknown): value is Row {
  return isObject(value) && Object.values(value).every(cell =>
    cell === null || typeof cell === 'string' || typeof cell === 'boolean' || typeof cell === 'number' && Number.isFinite(cell),
  );
}

export function dataset(value: unknown): Dataset {
  const error = shapeError(value);
  if (error) throw new InputError(error);
  return value as Dataset;
}

export function emptyData(): Dataset {
  return {
    schema_version: 1, school_year: '', period: '', demo: false, confirmed: false, max_per_day: 1,
    teachers: [], sections: [], subjects: [], requirements: [], loads: [], bells: [], unavailable: [], source_notes: [],
  };
}

// Preserve the Python store's sorted JSON format for period keys and existing snapshots.
export function fingerprint(value: unknown, serialized?: string): string {
  const sourceNumber = Symbol();
  function canonical(item: unknown): string {
    if (Array.isArray(item)) return '[' + item.map(canonical).join(', ') + ']';
    if (isObject(item)) {
      if (sourceNumber in item) return item[sourceNumber] as string;
      const keys = Object.keys(item).filter(key => item[key] !== undefined).sort((left, right) => {
        const a = Array.from(left);
        const b = Array.from(right);
        for (let i = 0; i < Math.min(a.length, b.length); i++) {
          const difference = a[i].codePointAt(0)! - b[i].codePointAt(0)!;
          if (difference) return difference;
        }
        return a.length - b.length;
      });
      return '{' + keys.map(key => JSON.stringify(key) + ': ' + canonical(item[key])).join(', ') + '}';
    }
    if (typeof item === 'number' && !Number.isFinite(item)) throw new InputError('Non-finite numbers are not allowed.');
    return JSON.stringify(item) ?? 'null';
  }
  // Node 24 exposes the original numeric token, including legacy Python values like 1.0.
  const input = serialized === undefined ? value : JSON.parse(serialized, (_key, item, context?: { source?: string }) =>
    typeof item === 'number' && context?.source ? { [sourceNumber]: context.source } : item);
  return createHash('sha256').update(canonical(input)).digest('hex');
}

export const newId = () => randomUUID().replaceAll('-', '');
export const text = (value: unknown): string => value == null ? '' : String(value).trim();
export const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
export const tuple = (...values: (string | number)[]): string => JSON.stringify(values);
export const splitList = (value: unknown): string[] => text(value).split(',').map(part => part.trim()).filter(Boolean);
export const message = (error: unknown): string => error instanceof Error ? error.message : 'Invalid scheduling input.';
export const overlaps = (a: Interval, b: Interval): boolean => a.day === b.day && a.start < b.end && b.start < a.end;

export function integer(value: unknown, min = 0, max = 10000): number {
  if (typeof value === 'boolean' || value == null) throw new InputError('Enter a whole number.');
  const string = text(value);
  if (!/^\d+(?:\.0+)?$/.test(string)) throw new InputError('Enter a whole number; blanks, fractions and formulas are not allowed.');
  const number = Number(string);
  if (number < min || number > max) throw new InputError(`Enter a whole number from ${min} to ${max}.`);
  return number;
}

export function minute(value: unknown): number {
  const match = /^(\d{1,2}):(\d{2})\s*([ap]m)?$/i.exec(text(value));
  if (!match) throw new InputError('Enter a valid time, for example 07:30 or 1:15 PM.');
  let hour = Number(match[1]);
  const mins = Number(match[2]);
  const suffix = match[3];
  if (mins > 59 || (suffix ? hour < 1 || hour > 12 : hour > 23)) throw new InputError('Time is outside the clock range.');
  if (suffix) hour = hour % 12 + (suffix.toLowerCase() === 'pm' ? 12 : 0);
  return hour * 60 + mins;
}

export function clock(value: number): string {
  return [Math.floor(value / 60), value % 60].map(part => String(part).padStart(2, '0')).join(':');
}

export function days(value: unknown): Day[] {
  const string = text(value);
  if (string.includes('-')) {
    const parts = string.split('-').map(part => daysOfWeek.indexOf(part.trim() as Day));
    if (parts.length !== 2 || parts.some(part => part < 0)) {
      throw new InputError('Use Mon-Fri, Mon-Thu, Fri, or comma-separated days such as Mon,Wed.');
    }
    if (parts[0] > parts[1]) throw new InputError('The first day must come before the last day.');
    return daysOfWeek.slice(parts[0], parts[1] + 1);
  }
  const result = string.split(',').map(part => part.trim() as Day);
  if (result.some(part => !daysOfWeek.includes(part)) || new Set(result).size !== result.length) {
    throw new InputError('Use Mon through Sat; separate multiple days with commas.');
  }
  return result;
}

export function append<T>(map: Map<string, T[]>, key: string, value: T): void {
  const values = map.get(key);
  if (values) values.push(value);
  else map.set(key, [value]);
}

export function count(map: Map<string, number>, key: string, amount = 1): void {
  map.set(key, (map.get(key) ?? 0) + amount);
}

export const strandOf = (row: Row, subjects: Map<string, Row>): string =>
  text(row.strand || subjects.get(text(row.subject))?.strand);
export const classKey = (row: Row, subjects: Map<string, Row>): string =>
  tuple(text(row.section), text(row.subject), strandOf(row, subjects));

export function cohorts(row: Row, model: Model): string[] {
  const strand = strandOf(row, model.subjects);
  if (strand) return [strand];
  const strands = splitList(model.sections.get(text(row.section))?.strands);
  return strands.length ? strands : ['ALL'];
}

export const adviserIds = (section: Row): string[] => splitList(section.advisers ?? section.adviser);

export function meetingTeachers(row: Row, model: Model): Set<string> {
  const staff = [text(row.teacher)];
  const section = model.sections.get(text(row.section));
  if (section && model.hasDayPlans && model.subjects.get(text(row.subject))?.kind === 'Homeroom') staff.push(...adviserIds(section));
  return new Set(staff);
}
