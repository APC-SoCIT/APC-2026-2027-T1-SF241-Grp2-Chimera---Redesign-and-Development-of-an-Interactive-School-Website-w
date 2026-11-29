import { fromBuffer } from 'yauzl';
import type { Cell, Worksheet } from 'exceljs';
import { classKey, clock, count, emptyData, InputError, strandOf, text, tuple, type Dataset, type Row } from './input.js';

export const workbookType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const maxUploadBytes = 5 * 1024 * 1024;
const maxExpandedBytes = 30 * 1024 * 1024;
const wrongFormat = 'Choose an .xlsx SNCS Teaching Load Template, not a PDF or legacy .xls file.';

const headers = {
  Teachers: ['Teacher ID', 'Full Name', 'Regular Load Limit (min/week)', 'Also Teaches Elementary?', 'Other Assignments'],
  Sections: ['Grade Level', 'Section', 'Strand(s)', 'Adviser', 'Recess Group'],
  Subjects: ['Subject', 'Grade Level', 'Type', 'Strand (if strand subject)'],
  'Teaching Loads': ['Teacher', 'Subject', 'Grade', 'Section', 'Strand Only (combined classes)', '60-min meetings / week', '45-min meetings / week', 'Weekly Minutes', 'Check'],
  'Bell Schedule': ['Grade Group', 'Days', 'Slot', 'Type', 'Start Time', 'End Time', 'Minutes'],
  'Unavailable Times': ['Teacher', 'Day', 'Start Time', 'End Time', 'Reason'],
};

// Validate expanded sizes before ExcelJS loads the archive into memory.
function checkArchive(content: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    fromBuffer(content, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error) { reject(new InputError(wrongFormat)); return; }
      let bytes = 0;
      const fail = (reason: string) => {
        reject(new InputError(reason));
        zip.close();
      };
      zip.once('error', () => fail(wrongFormat));
      zip.once('end', resolve);
      zip.on('entry', entry => {
        if (bytes + entry.uncompressedSize > maxExpandedBytes) {
          fail('The expanded workbook is too large (30 MB maximum).');
          return;
        }
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) { fail(wrongFormat); return; }
          stream.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > maxExpandedBytes) {
              stream.destroy();
              fail('The expanded workbook is too large (30 MB maximum).');
            }
          });
          stream.once('error', () => fail(wrongFormat));
          stream.once('end', () => zip.readEntry());
        });
      });
      zip.readEntry();
    });
  });
}

type CellValue = Row[string] | Date;

function readCell(cell: Cell): CellValue {
  const value = cell.value;
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  return 'formula' in value || 'sharedFormula' in value ? '=' + (cell.formula ?? '') : cell.text;
}

function checkbox(value: CellValue): Row[string] {
  const normalized = text(value).toLowerCase();
  if (normalized === 'yes' || normalized === 'true') return true;
  if (normalized === 'no' || normalized === 'false') return false;
  return scalar(value);
}

function scalar(value: CellValue): Row[string] {
  return value instanceof Date ? value.toISOString() : value;
}

function excelClock(value: CellValue): string {
  if (value instanceof Date && !value.getUTCSeconds() && !value.getUTCMilliseconds()) {
    return clock(value.getUTCHours() * 60 + value.getUTCMinutes());
  }
  if (typeof value === 'number' && value >= 0 && value < 1) {
    const minutes = value * 1440;
    if (Math.abs(minutes - Math.round(minutes)) < 0.00001) return clock(Math.round(minutes));
  }
  return text(scalar(value));
}

function table(sheet: Worksheet, name: keyof typeof headers, editable: number[]) {
  const expected = headers[name];
  if (sheet.rowCount > 10000 || sheet.columnCount > 40) {
    throw new InputError(`${name}: sheet is too large; remove excessive unused rows/columns.`);
  }
  for (let header = 1; header <= Math.min(12, sheet.rowCount); header++) {
    const row = sheet.getRow(header);
    const actual = Array.from({ length: sheet.columnCount }, (_, index) => text(readCell(row.getCell(index + 1))));
    if (!expected.every(column => actual.includes(column))) continue;
    if (expected.some(column => actual.filter(cell => cell === column).length > 1)) {
      throw new InputError(`${name}: duplicate column headers.`);
    }
    const positions = expected.map(column => actual.indexOf(column) + 1);
    const records: { source: Row; cells: CellValue[] }[] = [];
    for (let number = header + 1; number <= sheet.rowCount; number++) {
      const row = sheet.getRow(number);
      const cells = positions.map(position => readCell(row.getCell(position)));
      if (editable.some(index => cells[index] != null && cells[index] !== '')) {
        records.push({ source: { _sheet: name, _row: number }, cells });
      }
    }
    if (records.length > 2000) throw new InputError(`${name}: at most 2,000 input records are supported.`);
    return records;
  }
  throw new InputError(`${name}: expected headers not found in the first 12 rows. Keep the original column names.`);
}

export async function readWorkbook(content: Buffer): Promise<Dataset> {
  if (content.length > maxUploadBytes) throw new InputError('The workbook must be at most 5 MB.');
  await checkArchive(content);
  const { default: ExcelJS } = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(Uint8Array.from(content).buffer); }
  catch { throw new InputError(wrongFormat); }
  const missing = Object.keys(headers).filter(name => !workbook.getWorksheet(name));
  if (missing.length) throw new InputError('Missing SNCS input sheets: ' + missing.join(', ') + '. Use the multi-sheet SNCS template.');
  const records = (name: keyof typeof headers, ...editable: number[]) => table(workbook.getWorksheet(name)!, name, editable);
  const data = emptyData();
  data.source_notes = [
    'Imported into a review preview. Nothing has been saved or published.',
    'Enter the target school year and period. G11 terms and G12 semesters must be confirmed with the school.',
    'Derived Grade, Weekly Minutes, Check, Summary and Recess Group formulas are ignored; the system recalculates them.',
    'Curriculum requirements are seeded from named loads plus Core/Homeroom coverage. Confirm them independently against the official curriculum, especially strand/subtrack offerings.',
    'Default maximum is one meeting per subject/section per day. Confirm this rule; no sample bell times or section allocations are invented.',
  ];
  for (const { source, cells: row } of records('Teachers', 0, 1, 2, 3, 4)) {
    data.teachers.push({ ...source, id: text(row[0]), name: text(row[1]), limit: scalar(row[2]), elementary: checkbox(row[3]),
      extra_minutes: 0, availability_confirmed: false, approved_overload: 0, overload_reason: '' });
  }
  const names = new Map<string, number>();
  for (const teacher of data.teachers) count(names, text(teacher.name));
  const ids = new Map(data.teachers.filter(row => names.get(text(row.name)) === 1).map(row => [text(row.name), text(row.id)]));
  const teacherId = (cell: CellValue) => ids.get(text(cell)) ?? text(cell);
  for (const { source, cells: row } of records('Sections', 0, 1, 2, 3)) {
    data.sections.push({ ...source, id: text(row[1]), grade: scalar(row[0]), strands: text(row[2]), advisers: teacherId(row[3]) });
  }
  for (const { source, cells: row } of records('Subjects', 0, 1, 2, 3)) {
    data.subjects.push({ ...source, id: text(row[0]), grade: scalar(row[1]), kind: text(row[2]), strand: text(row[3]) });
  }
  for (const { source, cells: row } of records('Teaching Loads', 0, 1, 3, 4, 5, 6)) {
    data.loads.push({ ...source, id: 'LOAD-' + source._row, teacher: teacherId(row[0]), subject: text(row[1]), section: text(row[3]),
      strand: text(row[4]), n60: scalar(row[5]), n45: scalar(row[6]) });
  }
  for (const { source, cells: row } of records('Bell Schedule', 0, 1, 2, 3, 4, 5)) {
    data.bells.push({ ...source, group: text(row[0]), days: text(row[1]), label: text(row[2]), kind: text(row[3]),
      start: excelClock(row[4]), end: excelClock(row[5]) });
  }
  for (const { source, cells: row } of records('Unavailable Times', 0, 1, 2, 3, 4)) {
    data.unavailable.push({ ...source, teacher: teacherId(row[0]), days: text(row[1]), start: excelClock(row[2]),
      end: excelClock(row[3]), reason: text(row[4]) });
  }
  const subjects = new Map(data.subjects.map(row => [text(row.id), row]));
  const included = new Set<string>();
  for (const row of data.loads) {
    if (!row.section || !subjects.has(text(row.subject))) continue;
    const key = classKey(row, subjects);
    if (included.has(key)) continue;
    included.add(key);
    data.requirements.push({ id: 'REQ-' + included.size, section: row.section, subject: row.subject,
      strand: strandOf(row, subjects), n60: row.n60, n45: row.n45 });
  }
  for (const subject of data.subjects) {
    if (subject.kind !== 'Core' && subject.kind !== 'Homeroom') continue;
    for (const section of data.sections) {
      const key = tuple(text(section.id), text(subject.id), '');
      if (subject.grade !== 'Any' && subject.grade !== section.grade || included.has(key)) continue;
      included.add(key);
      data.requirements.push({ id: 'REQ-' + included.size, section: section.id, subject: subject.id, strand: '', n60: '', n45: '' });
    }
  }
  return data;
}
