import {
  adviserIds, append, classKey, cohorts, count, days, daysOfWeek, groups, InputError, integer, meetingTeachers,
  message, minute, overlaps, shapeError, splitList, strandOf, tables, text, tuple,
  type Block, type Dataset, type Load, type Model, type RecordIssue, type Report, type Requirement, type Row,
  type Section, type Slot, type Subject, type Teacher,
} from './input.js';
import { cutoffViolations, prepareSchoolDays } from './school-day.js';

const identityTables = ['teachers', 'sections', 'subjects', 'requirements', 'loads'] as const;
const durations = [60, 45] as const;
const quantity = (row: Requirement, duration: typeof durations[number]) => duration === 60 ? row.n60 : row.n45;
const byId = <T extends Row>(rows: T[]) => new Map(rows.filter(row => typeof row.id === 'string').map(row => [row.id as string, row]));

function checkIds(rows: Row[], table: string, issue: RecordIssue) {
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.id;
    if (typeof key !== 'string' || !key || key.startsWith('=')) {
      issue('ID', 'Enter a nonempty text ID or name.', table, row, 'id');
    } else {
      const folded = key.toUpperCase().toLowerCase();
      if (seen.has(folded)) issue('DUPLICATE', `Duplicate ID/name: ${key}. Keep one authoritative record.`, table, row, 'id');
      seen.add(folded);
    }
  }
}

function checkNumber(row: Row, field: string, min: number, max: number, table: string, issue: RecordIssue) {
  try { row[field] = integer(row[field], min, max); }
  catch (error) {
    issue('NUMBER', message(error), table, row, field);
    row[field] = 0;
  }
}

function checkCatalogue(rows: Record<typeof tables[number], Row[]>, secondaryFirst: boolean, issue: RecordIssue) {
  const teacherNames = new Set();
  for (const row of rows.teachers) {
    if (typeof row.name !== 'string' || !row.name || row.name.startsWith('=')) {
      issue('NAME', 'Enter a teacher name.', 'teachers', row, 'name');
    } else {
      const folded = row.name.toUpperCase().toLowerCase();
      if (teacherNames.has(folded)) {
        issue('AMBIGUOUS_NAME', 'Teacher names must be distinct for this name-based Excel template.', 'teachers', row, 'name');
      }
      teacherNames.add(folded);
    }
    for (const field of ['limit', 'extra_minutes', 'approved_overload']) checkNumber(row, field, 0, 6000, 'teachers', issue);
    if (row.approved_overload && !text(row.overload_reason)) {
      issue('APPROVAL_REASON', 'Record the reason and approver for this workload allowance.', 'teachers', row, 'overload_reason');
    }
    for (const field of ['elementary', 'availability_confirmed']) {
      if (typeof row[field] !== 'boolean') issue('BOOLEAN', `${field} must be Yes or No.`, 'teachers', row, field);
    }
    if (row.elementary && (!row.extra_minutes || !secondaryFirst && !row.availability_confirmed)) {
      issue('EXTERNAL_COMMITMENTS', 'Confirm all elementary commitments, enter their weekly minutes, and block their actual times.', 'teachers', row);
    }
  }
  for (const row of rows.sections) {
    checkNumber(row, 'grade', 7, 12, 'sections', issue);
    const strands = splitList(row.strands);
    if (strands.length !== new Set(strands).size) issue('STRAND', 'A section cannot list the same strand twice.', 'sections', row, 'strands');
    const grade = Number(row.grade);
    row.group = grade <= 8 ? '7-8' : grade <= 10 ? '9-10' : String(grade);
  }
  for (const row of rows.subjects) {
    if (row.grade !== 'Any') checkNumber(row, 'grade', 7, 12, 'subjects', issue);
    if (row.kind !== 'Core' && row.kind !== 'Strand' && row.kind !== 'Homeroom') {
      issue('SUBJECT_TYPE', 'Choose Core, Strand or Homeroom.', 'subjects', row, 'kind');
    }
    if (row.kind === 'Strand' && !row.strand) issue('STRAND', 'A strand subject needs an explicit strand.', 'subjects', row, 'strand');
    if (row.kind !== 'Strand' && row.strand) issue('STRAND', 'Only Strand subjects can specify a strand.', 'subjects', row, 'strand');
  }
}

function checkAssignments(data: Dataset, model: Model, issue: RecordIssue) {
  for (const table of ['loads', 'requirements'] as const) {
    const seen = new Set<string>();
    for (const row of model[table]) {
      const automatic = table === 'loads' && row.allocation === 'auto' && !row.section;
      const section = model.sections.get(row.section);
      const subject = model.subjects.get(row.subject);
      if (!automatic && !section) issue('REFERENCE', 'Select a known section; missing assignments are never guessed.', table, row, 'section');
      if (!subject) issue('REFERENCE', 'Select a known subject; missing assignments are never guessed.', table, row, 'subject');
      if (table === 'loads' && !model.teachers.has((row as Load).teacher)) {
        issue('TEACHER', 'Assign a teacher from the Teachers list.', table, row, 'teacher');
      }
      if ((row.n60 === null || row.n60 === undefined || (row.n60 as unknown) === '') &&
          (row.n45 === null || row.n45 === undefined || (row.n45 as unknown) === '')) {
        issue('MISSING_FREQUENCY', `${row.subject ?? 'Class'} / ${row.section ?? 'section'}: enter the required weekly 60- and 45-minute meeting counts.`, table, row);
        row.n60 = row.n45 = 0;
      } else {
        for (const field of ['n60', 'n45']) checkNumber(row, field, 0, 30, table, issue);
        if (row.n60 + row.n45 === 0) issue('NO_DEMAND', 'Enter at least one required meeting.', table, row);
      }
      if (!subject) continue;
      if (automatic) {
        const load = row as Load;
        if (subject.kind !== 'Strand' && row.strand) issue('CORE_SPLIT', 'Core/homeroom lessons occupy the whole section.', table, row, 'strand');
        if (subject.strand && row.strand && row.strand !== subject.strand) {
          issue('STRAND', 'The load strand must match the subject strand.', table, row, 'strand');
        }
        const allowed = splitList(row.candidate_sections);
        const eligible = [...model.sections.values()]
          .filter(candidate => (subject.grade === 'Any' || candidate.grade === subject.grade) &&
            (!subject.strand || splitList(candidate.strands).includes(text(subject.strand))))
          .map(candidate => candidate.id);
        if (allowed.length && (new Set(allowed).size !== allowed.length || allowed.some(candidate => !eligible.includes(candidate)))) {
          issue('ALLOCATION', 'Candidate sections must be distinct and match the subject grade/strand.', table, row, 'candidate_sections');
        }
        let sections = allowed.length ? allowed : eligible;
        if (data.day_plans?.length && subject.kind === 'Homeroom') {
          sections = sections.filter(id => {
            const candidate = model.sections.get(id);
            return candidate && adviserIds(candidate).includes(load.teacher);
          });
        }
        model.eligibleSections.set(load.id, sections);
        if (!sections.length) {
          issue('ALLOCATION', 'No eligible sections for this subject and teacher. Add matching sections or select the correct subject/adviser.', table, row, 'section');
        }
        continue;
      }
      if (!section) continue;
      if (table === 'loads') model.eligibleSections.set(row.id, [section.id]);
      if (subject.grade !== 'Any' && subject.grade !== section.grade) issue('GRADE', `${subject.id} does not match the section grade.`, table, row);
      const strand = strandOf(row, model.subjects);
      if (subject.kind !== 'Strand' && row.strand) issue('CORE_SPLIT', 'Core/homeroom lessons occupy the whole combined section.', table, row, 'strand');
      if (subject.strand && strand !== subject.strand) issue('STRAND', 'The load strand must match the subject strand.', table, row, 'strand');
      if (strand && !splitList(section.strands).includes(strand)) issue('STRAND', `${strand} is not in this section.`, table, row, 'strand');
      const key = classKey(row, model.subjects);
      if (seen.has(key)) issue('DUPLICATE_CLASS', 'This subject/section/strand already has a record. Co-teaching is not supported.', table, row);
      seen.add(key);
    }
  }
}

function checkCurriculum(model: Model, issue: RecordIssue) {
  const key = (row: Row) => classKey(row, model.subjects);
  const demand = new Map(model.requirements.map(row => [key(row), row]));
  const assigned = new Map(model.loads.filter(row => row.section).map(row => [key(row), row]));
  const automatic = model.loads.filter(row => !row.section && row.allocation === 'auto');
  for (const load of automatic) {
    const sections = (model.eligibleSections.get(load.id) ?? []).filter(section => {
      const id = key({ ...load, section });
      const required = demand.get(id);
      return required && !assigned.has(id) && required.n60 === load.n60 && required.n45 === load.n45;
    });
    model.eligibleSections.set(load.id, sections);
    if (!sections.length) {
      issue('UNAPPROVED_CLASS', 'No unassigned curriculum class matches this automatic load and its weekly meetings. Review curriculum and assignments.', 'loads', load);
    }
  }
  for (const [id, requirement] of demand) {
    const load = assigned.get(id);
    if (!load && !automatic.some(row => model.eligibleSections.get(row.id)?.includes(requirement.section) &&
      row.subject === requirement.subject && strandOf(row, model.subjects) === strandOf(requirement, model.subjects))) {
      issue('UNSTAFFED', `${requirement.section} / ${requirement.subject} has required meetings but no teacher. Assign a teacher or resolve the staffing shortage.`, 'requirements', requirement);
    } else if (load && (requirement.n60 !== load.n60 || requirement.n45 !== load.n45)) {
      issue('DEMAND_MISMATCH', 'Assigned meetings must match the curriculum requirement, including 45/60-minute counts.', 'loads', load);
    }
  }
  for (const [id, load] of assigned) {
    if (!demand.has(id)) issue('UNAPPROVED_CLASS', 'Add a curriculum requirement for this class before scheduling.', 'loads', load);
  }
  for (const subject of model.subjects.values()) {
    if (subject.kind !== 'Core' && subject.kind !== 'Homeroom') continue;
    for (const section of model.sections.values()) {
      if ((subject.grade === 'Any' || subject.grade === section.grade) && !demand.has(tuple(section.id, subject.id, ''))) {
        issue('CURRICULUM_GAP', `Add the ${subject.id} requirement for ${section.id}, or correct the active subject catalogue.`, 'requirements');
      }
    }
  }
}

function checkTimeRows(bells: Row[], unavailable: Row[], model: Model, secondaryFirst: boolean, issue: RecordIssue) {
  for (const [table, rows] of [['bells', bells], ['unavailable', unavailable]] as const) {
    for (const row of rows) {
      if (table === 'unavailable' && row.deferred === true) {
        if (secondaryFirst && model.teachers.get(text(row.teacher))?.elementary && !row.days && !row.start && !row.end) continue;
        issue('TIME', 'Only undated elementary commitments may be deferred in a labeled secondary-first trial.', table, row);
        continue;
      }
      if (table === 'bells' && !row.start && !row.end) continue;
      try {
        const activeDays = days(row.days);
        const start = minute(row.start);
        const end = minute(row.end);
        if (start >= end) throw new InputError('The end must be later than the start; overnight classes are unsupported.');
        if (table === 'bells') {
          if (typeof row.group !== 'string' || ![...groups, '11-12'].includes(row.group)) throw new InputError('Choose grade group 7-8, 9-10, 11 or 12.');
          if (row.kind !== 'Class' && row.kind !== 'Recess' && row.kind !== 'Lunch') throw new InputError('Choose Class, Recess or Lunch.');
          if (row.kind === 'Class' && end - start !== 45 && end - start !== 60) {
            throw new InputError('This template supports 45- and 60-minute class periods.');
          }
          const gradeGroups = row.group === '11-12' ? ['11', '12'] : [row.group];
          for (const day of activeDays) {
            for (const group of gradeGroups) model.slots.push({ ...row, day, group, start, end });
          }
        } else {
          const teacher = row.teacher;
          if (typeof teacher !== 'string' || !model.teachers.has(teacher)) throw new InputError('Choose a teacher from the Teachers list.');
          for (const day of activeDays) model.blocks.push({ ...row, day, teacher, start, end });
        }
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        issue('TIME', message(error), table, row);
      }
    }
  }
  const bellGroups = new Map<string, Slot[]>();
  for (const slot of model.slots) append(bellGroups, tuple(slot.group, slot.day), slot);
  for (const slots of bellGroups.values()) {
    slots.sort((a, b) => a.start - b.start);
    for (let i = 1; i < slots.length; i++) {
      const a = slots[i - 1];
      const b = slots[i];
      if (overlaps(a, b)) issue('BELL_OVERLAP', `${a.group} ${a.day}: ${a.label} overlaps ${b.label} (including breaks).`, 'bells', b);
    }
  }
  model.slots = model.slots.filter(row => row.kind === 'Class');
  for (const group of new Set([...model.sections.values()].map(row => row.group))) {
    if (!model.slots.some(slot => slot.group === group)) {
      issue('MISSING_BELLS', `Enter actual class times for grade group ${group}. Blank times are never replaced with sample bells.`, 'bells');
    }
  }
  for (const teacher of model.teachers.values()) {
    if (teacher.elementary && !secondaryFirst && !model.blocks.some(block => block.teacher === teacher.id)) {
      issue('EXTERNAL_TIMES', `${teacher.name}: enter all fixed elementary class times.`, 'unavailable');
    }
  }
}

function checkCapacity(model: Model, report: Report, issue: RecordIssue) {
  const teacherMinutes = new Map<string, number>();
  const blocksByTeacher = new Map<string, Block[]>();
  const slotIndices = new Map<string, number[]>();
  for (const block of model.blocks) append(blocksByTeacher, block.teacher, block);
  model.slots.forEach((slot, index) => append(slotIndices, tuple(slot.group, slot.end - slot.start), index));
  for (const load of model.loads) {
    count(teacherMinutes, load.teacher, load.n60 * 60 + load.n45 * 45);
    for (const duration of durations) {
      const needed = quantity(load, duration);
      let maxCapacity = 0;
      for (const section of model.eligibleSections.get(load.id) ?? []) {
        const occupied = meetingTeachers({ ...load, section }, model);
        const blocks = [...occupied].flatMap(teacher => blocksByTeacher.get(teacher) ?? []);
        const candidates = slotIndices.get(tuple(model.sections.get(section)!.group, duration)) ?? [];
        const options = candidates.filter(index => !blocks.some(block => overlaps(model.slots[index], block)));
        model.choices.set(tuple(load.id, section, duration), options);
        let daysCapacity = 0;
        for (const day of daysOfWeek) {
          daysCapacity += Math.min(model.daily, options.filter(index => model.slots[index].day === day).length);
        }
        maxCapacity = Math.max(maxCapacity, daysCapacity);
      }
      if (needed > maxCapacity) {
        issue('CLASS_CAPACITY', `${load.subject} / ${load.section || 'automatic section'} needs ${needed} × ${duration}-minute meetings; at most ${maxCapacity} fit with availability and daily limits.`, 'loads', load);
      }
    }
  }
  for (const teacher of model.teachers.values()) {
    const required = (teacherMinutes.get(teacher.id) ?? 0) + teacher.extra_minutes;
    const allowed = teacher.limit + teacher.approved_overload;
    report.capacity.push({ teacher: teacher.name, required, allowed, remaining: allowed - required });
    if (required > allowed) {
      issue('WORKLOAD', `${teacher.name} needs ${required} minutes/week; allowed ${allowed}. Short by ${required - allowed} minutes. Reassign work or record an approved allowance after school review.`, 'teachers', teacher);
    }
  }
  const sectionNeeds = new Map<string, number>();
  for (const requirement of model.requirements) {
    for (const cohort of cohorts(requirement, model)) {
      for (const duration of durations) count(sectionNeeds, tuple(requirement.section, cohort, duration), quantity(requirement, duration));
    }
  }
  for (const [key, needed] of sectionNeeds) {
    const [id, cohort, duration] = JSON.parse(key) as [string, string, number];
    const section = model.sections.get(id)!;
    const available = slotIndices.get(tuple(section.group, duration))?.length ?? 0;
    if (needed > available) issue('SECTION_CAPACITY', `${id} (${cohort}) needs ${needed} × ${duration}-minute periods; only ${available} exist.`, 'sections', section);
  }
}

export function validate(value: unknown): { report: Report; model?: Model } {
  const report: Report = { errors: [], warnings: [], capacity: [], counts: {} };
  const issue: RecordIssue = (code, message, table = '', row, field = '', warning = false) => {
    const source = typeof row === 'object' ? row : undefined;
    report[warning ? 'warnings' : 'errors'].push({
      code, message, table, row: source ? source._row ?? null : typeof row === 'number' ? row : null,
      record: source?.id ?? '', sheet: source?._sheet ?? table, field,
    });
  };
  const error = shapeError(value);
  if (error) {
    issue('FORMAT', error);
    return { report };
  }
  const data = value as Dataset;
  for (const violation of cutoffViolations(data)) issue('SCHOOL_CUTOFF', violation.message, violation.table, violation.row, violation.field);
  for (const field of ['school_year', 'period'] as const) {
    if (!data[field].trim()) issue('PERIOD', `Enter ${field.replace('_', ' ')} before validating.`);
  }
  let daily = 1;
  try { daily = integer(data.max_per_day, 1, 6); }
  catch (error) { issue('DAILY_LIMIT', message(error), '', undefined, 'max_per_day'); }
  const secondaryFirst = data.trial === true && data.elementary_after_secondary === true;
  if (data.elementary_after_secondary && !data.trial) {
    issue('POLICY', 'Elementary-after-secondary is a provisional trial policy, not a confirmed school rule.');
  }
  const rows = Object.fromEntries(tables.map(table => {
    report.counts[table] = data[table].length;
    if (table !== 'unavailable' && !data[table].length) issue('EMPTY', `Add ${table} records before generation.`, table);
    return [table, data[table].map((source, index) => {
      const row: Row = { _row: index + 1, ...source };
      return Object.fromEntries(Object.entries(row).map(([key, cell]) => [key, typeof cell === 'string' ? cell.trim() : cell]));
    })];
  })) as Record<typeof tables[number], Row[]>;
  for (const table of identityTables) checkIds(rows[table], table, issue);
  checkCatalogue(rows, secondaryFirst, issue);
  const model: Model = {
    daily, teachers: byId(rows.teachers as Teacher[]), sections: byId(rows.sections as Section[]),
    subjects: byId(rows.subjects as Subject[]), loads: rows.loads as Load[], requirements: rows.requirements as Requirement[],
    slots: [], blocks: [], activities: [], hasDayPlans: false, eligibleSections: new Map(), choices: new Map(),
  };
  checkAssignments(data, model, issue);
  if (!report.errors.length) checkCurriculum(model, issue);
  checkTimeRows(rows.bells, rows.unavailable, model, secondaryFirst, issue);
  prepareSchoolDays(data, model, issue);
  if (report.errors.length) return { report };
  checkCapacity(model, report, issue);
  if (!data.confirmed) issue('UNCONFIRMED', 'Draft testing only: curriculum, bell times and availability need coordinator confirmation before local publication.', '', undefined, '', true);
  if (data.trial) issue('TRIAL', 'TRIAL ONLY: provisional times, curriculum choices and workload allowances are not school approval. This scenario cannot be published.', '', undefined, '', true);
  if (secondaryFirst) issue('ELEMENTARY_DEFERRED', 'Trial assumption: elementary is scheduled after JHS/SHS and must respect occupied times. Elementary timetable feasibility has not been established; its weekly teaching minutes still count toward workload.', '', undefined, '', true);
  issue('SCOPE', 'Checks cover supplied curriculum, teacher/section/strand overlap, bell times, availability and workload. Rooms, travel time, qualifications and student elective overlaps are not modeled yet.', '', undefined, '', true);
  return report.errors.length ? { report } : { report, model };
}
