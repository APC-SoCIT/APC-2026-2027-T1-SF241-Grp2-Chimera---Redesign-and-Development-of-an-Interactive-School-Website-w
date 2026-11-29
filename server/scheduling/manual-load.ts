import { classKey, dataset, InputError, integer, isObject, message, newId, strandOf, text, type Row } from './input.js';
import { validate } from './validation.js';

export class LoadInputError extends InputError {
  constructor(readonly fields: Record<string, string>) {
    super('Review the teaching-load fields before saving.');
  }
}

export function prepareLoad(value: unknown, values: Record<string, unknown>, editingId: unknown, addRequirement: unknown) {
  const data = dataset(value);
  if (typeof addRequirement !== 'boolean') throw new InputError('Provide teaching-load fields and an explicit curriculum option.');
  const candidate = structuredClone(data);
  for (const table of ['teachers', 'sections', 'subjects', 'requirements', 'loads'] as const) {
    candidate[table] = candidate[table].map(record => Object.fromEntries(Object.entries(record)
      .map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value])));
  }
  const fields = new Map<string, string>();
  const automatic = values.allocation === 'auto' && !values.section;
  if (typeof (Object.hasOwn(values, 'candidate_sections') ? values.candidate_sections : '') !== 'string') {
    fields.set('section', 'Choose eligible sections using text IDs.');
  }
  const assignmentFields = ['teacher', 'section', 'subject', 'strand'];
  const row: Row = {};
  for (const field of assignmentFields) {
    const value = Object.hasOwn(values, field) ? values[field] : '';
    if (typeof value !== 'string') fields.set(field, 'Choose a value from the list.');
    else if (field !== 'strand' && !value.trim() && !(field === 'section' && automatic)) fields.set(field, `Choose a ${field}.`);
    row[field] = typeof value === 'string' ? value.trim() : '';
  }
  if (editingId != null && (typeof editingId !== 'string' || data.loads.filter(load => load.id === editingId).length !== 1)) {
    throw new InputError('The teaching load to edit was not found. Reopen the saved period.');
  }
  const index = editingId ? candidate.loads.findIndex(load => load.id === editingId) : -1;
  const previous = candidate.loads[index];
  row.id = text(editingId) || 'LOAD-' + newId().slice(0, 12);
  row.allocation = automatic ? 'auto' : 'fixed';
  row.candidate_sections = isObject(values) && typeof values.candidate_sections === 'string' ? values.candidate_sections : previous?.candidate_sections ?? '';
  for (const field of ['n60', 'n45']) {
    try { row[field] = integer(values[field], 0, 30); }
    catch (error) { fields.set(field, message(error)); }
  }
  if (fields.size) throw new LoadInputError(Object.fromEntries(fields));
  if (row.n60 === 0 && row.n45 === 0) {
    throw new LoadInputError({ n60: 'Enter at least one weekly meeting.', n45: 'Both meeting counts cannot be zero.' });
  }
  const load = { ...previous, ...row };
  if (previous) candidate.loads[index] = load;
  else candidate.loads.push(load);
  const selected = { teachers: 'teacher', sections: 'section', subjects: 'subject' } as const;
  for (const issue of validate(candidate).report.errors) {
    if (issue.table === 'loads' && issue.record === load.id && !['UNAPPROVED_CLASS', 'DEMAND_MISMATCH'].includes(issue.code)) {
      const field = issue.field || 'assignment';
      if (!fields.has(field)) fields.set(field, issue.code === 'DUPLICATE_CLASS'
        ? 'This section and subject already have a teaching load. Use Edit on the existing assignment.' : issue.message);
    } else if (Object.hasOwn(selected, issue.table)) {
      const field = selected[issue.table as keyof typeof selected];
      if (issue.record === load[field] && !['EXTERNAL_COMMITMENTS', 'EXTERNAL_TIMES'].includes(issue.code) && !fields.has(field)) {
        fields.set(field, issue.message);
      }
    }
  }
  if (fields.size) throw new LoadInputError(Object.fromEntries(fields));
  const subjects = new Map(candidate.subjects.filter(row => typeof row.id === 'string').map(row => [text(row.id), row]));
  const teacher = candidate.teachers.find(row => typeof row.id === 'string' && row.id === load.teacher);
  if (!teacher || !subjects.has(text(load.subject))) throw new LoadInputError({ assignment: 'Choose valid teacher and subject records.' });
  load.strand = strandOf(load, subjects);
  const key = classKey(load, subjects);
  if (!automatic && candidate.loads.some(row => row.id !== load.id && subjects.has(text(row.subject)) && classKey(row, subjects) === key)) {
    throw new LoadInputError({ assignment: 'This section and subject already have a teaching load. Edit that assignment instead.' });
  }
  const requirements = automatic ? [] : candidate.requirements.filter(row => subjects.has(text(row.subject)) && classKey(row, subjects) === key);
  if (requirements.length > 1) throw new LoadInputError({ curriculum: 'Resolve duplicate curriculum requirements for this class first.' });
  if (requirements.length) {
    let n60: number, n45: number;
    try {
      n60 = integer(requirements[0].n60, 0, 30);
      n45 = integer(requirements[0].n45, 0, 30);
    } catch {
      throw new LoadInputError({ curriculum: 'Complete the official weekly meeting counts in Curriculum first.' });
    }
    if (n60 !== load.n60 || n45 !== load.n45) {
      throw new LoadInputError({ curriculum: `This class requires ${n60} × 60-minute and ${n45} × 45-minute meetings. Update Curriculum explicitly if the requirement has changed.` });
    }
  } else if (automatic) {
    if (addRequirement) throw new LoadInputError({ curriculum: 'Define curriculum for each section separately before generating automatic assignments.' });
  } else if (!addRequirement) {
    throw new LoadInputError({ curriculum: 'No curriculum requirement exists for this class. Add it in Curriculum, or select the option to create it with these counts.' });
  } else {
    const { section, subject, strand, n60, n45 } = load;
    candidate.requirements.push({ id: 'REQ-' + newId().slice(0, 12), section, subject, strand, n60, n45 });
  }
  let used: number, allowed: number;
  try {
    used = integer(teacher.extra_minutes, 0, 6000);
    for (const old of candidate.loads) {
      if (old.teacher === load.teacher) used += integer(old.n60, 0, 30) * 60 + integer(old.n45, 0, 30) * 45;
    }
    allowed = integer(teacher.limit, 0, 6000) + integer(teacher.approved_overload, 0, 6000);
  } catch {
    throw new LoadInputError({ teacher: "Correct this teacher's existing load counts and workload limits first." });
  }
  if (used > allowed) {
    throw new LoadInputError({ teacher: `This assignment would require ${used} minutes/week, including other teaching. The allowed load is ${allowed}; it exceeds the limit by ${used - allowed} minutes.` });
  }
  candidate.confirmed = false;
  return { data: candidate, load };
}
