import { dataset, fingerprint, InputError, integer, isObject, newId, type Dataset } from './input.js';
import { LoadInputError, prepareLoad } from './manual-load.js';
import { cutoffViolations } from './school-day.js';
import { solve, verify, type SolveResult } from './solver.js';
import { validate } from './validation.js';
import type { SchedulerDatabase } from './database.js';

export class Conflict extends InputError {}

type WorkspaceRow = { id: string; data: string; revision: string; updated: string };
type RunStatus = 'draft' | 'failed' | 'published' | 'superseded';
type RunRow = {
  id: string; workspace: string; input_hash: string; snapshot: string; result: string;
  status: RunStatus; created: string; reviewer: string | null; published: string | null;
};

function runResponse(row: RunRow) {
  const snapshot = JSON.parse(row.snapshot) as Dataset;
  return {
    id: row.id, workspace: row.workspace, status: row.status, created: row.created, reviewer: row.reviewer, published: row.published,
    snapshot, result: JSON.parse(row.result) as SolveResult,
    policy_errors: cutoffViolations(snapshot).map(violation => violation.message),
  };
}

const now = () => new Date().toISOString();
const newEditMessage = 'This period was changed elsewhere. Download your working copy, then reopen the saved period before saving again.';
const staleDraftMessage = 'This draft is stale. Generate a new version from the current inputs.';
const invalidDraftMessage = 'The saved draft failed independent verification. Generate a new version.';

export class SchedulerStore {
  private readonly periods: string;
  private readonly versions: string;
  private generating = false;

  constructor(private readonly db: SchedulerDatabase, private readonly solveDraft = solve) {
    this.periods = db.prefix + 'workspaces';
    this.versions = db.prefix + 'runs';
  }

  async health() {
    await this.db.read(async query => {
      await query(`SELECT id FROM ${this.periods} LIMIT 0`);
      await query(`SELECT id FROM ${this.versions} LIMIT 0`);
    });
    return { status: 'ready', service: 'scheduler', ...this.db.health };
  }

  async workspaces() {
    const rows = await this.db.read(query => query<WorkspaceRow>(`SELECT * FROM ${this.periods} ORDER BY updated DESC`));
    return rows.map(row => {
      const data = JSON.parse(row.data) as Dataset;
      return { id: row.id, revision: row.revision, updated: row.updated, school_year: data.school_year, period: data.period };
    });
  }

  async workspace(id: string) {
    const [row] = await this.db.read(query => query<WorkspaceRow>(`SELECT * FROM ${this.periods} WHERE id=$1`, [id]));
    if (!row) throw new InputError('Saved period not found.');
    return { id: row.id, revision: row.revision, data: JSON.parse(row.data) as Dataset };
  }

  async save(value: unknown, revision: unknown) {
    const data = dataset(value);
    const year = data.school_year.trim();
    const term = data.period.trim();
    if (!year || !term) throw new InputError('Enter the target school year and period before saving.');
    const id = fingerprint([year, term]);
    const nextRevision = newId();
    const serialized = JSON.stringify(data);
    await this.db.write(async query => {
      const [row] = await query<WorkspaceRow>(`SELECT revision FROM ${this.periods} WHERE id=$1`, [id]);
      if (row && row.revision !== revision) throw new Conflict(newEditMessage);
      await query(`INSERT INTO ${this.periods} (id,data,revision,updated) VALUES ($1,$2,$3,$4)
        ON CONFLICT(id) DO UPDATE SET data=excluded.data, revision=excluded.revision, updated=excluded.updated`,
      [id, serialized, nextRevision, now()]);
    });
    return { id, revision: nextRevision };
  }

  async saveLoad(value: unknown, revision: unknown, fields: unknown, editingId: unknown, addRequirement: unknown) {
    if (!isObject(fields)) throw new LoadInputError({ assignment: 'Provide the teaching-load fields.' });
    const count = integer(Object.hasOwn(fields, 'section_count') ? fields.section_count : 1, 1, 50);
    if (count !== 1 && (editingId || fields.allocation !== 'auto' || fields.section)) {
      throw new LoadInputError({ section_count: 'Multiple sections are available only for a new automatic assignment.' });
    }
    const loads = [];
    let data = dataset(value);
    for (let i = 0; i < count; i++) {
      const command = prepareLoad(data, fields, editingId, addRequirement);
      data = command.data;
      loads.push(command.load);
    }
    const saved = await this.save(data, revision);
    return { ...saved, data, load: loads[loads.length - 1], loads, report: validate(data).report };
  }

  async generate(id: string, revision: unknown, seconds: number, signal?: AbortSignal) {
    if (this.generating) throw new Conflict('A timetable is already being generated. Wait for it to finish, then try again.');
    this.generating = true;
    try {
      const current = await this.workspace(id);
      if (current.revision !== revision) throw new Conflict('Inputs changed. Reopen the saved period and generate again.');
      const snapshot = JSON.stringify(current.data);
      const result = await this.solveDraft(current.data, seconds, signal);
      signal?.throwIfAborted();
      const row: RunRow = {
        id: newId(), workspace: id, input_hash: fingerprint(current.data), snapshot, result: JSON.stringify(result),
        status: result.verified ? 'draft' : 'failed', created: now(), reviewer: null, published: null,
      };
      await this.db.write(query => query(`INSERT INTO ${this.versions} (id,workspace,input_hash,snapshot,result,status,created)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`, [row.id, id, row.input_hash, snapshot, row.result, row.status, row.created]));
      return runResponse(row);
    } finally { this.generating = false; }
  }

  async runs(id: string) {
    const rows = await this.db.read(query => query<RunRow>(`SELECT id,status,result,created,reviewer,input_hash FROM ${this.versions} WHERE workspace=$1 ORDER BY created DESC`, [id]));
    return rows.map(row => ({
      id: row.id, status: row.status, solver: (JSON.parse(row.result) as SolveResult).status,
      created: row.created, reviewer: row.reviewer, input_hash: row.input_hash,
    }));
  }

  async run(id: string) {
    const [row] = await this.db.read(query => query<RunRow>(`SELECT * FROM ${this.versions} WHERE id=$1`, [id]));
    if (!row) throw new InputError('Schedule version not found.');
    return runResponse(row);
  }

  async publish(id: string, reviewer: unknown) {
    if (typeof reviewer !== 'string' || !reviewer.trim()) throw new InputError('Enter the coordinator/reviewer name for the local review record.');
    return this.db.write(async query => {
      const [row] = await query<RunRow>(`SELECT * FROM ${this.versions} WHERE id=$1`, [id]);
      if (!row || row.status !== 'draft') throw new InputError('Only a verified draft can be published.');
      const run = runResponse(row);
      const [current] = await query<WorkspaceRow>(`SELECT data FROM ${this.periods} WHERE id=$1`, [row.workspace]);
      if (run.snapshot.trial) throw new InputError('A provisional trial cannot be published. Prepare school-confirmed inputs and generate a new version.');
      if (!current || fingerprint(JSON.parse(current.data)) !== fingerprint(run.snapshot)) throw new Conflict(staleDraftMessage);
      if (!run.snapshot.confirmed) throw new InputError('Confirm the curriculum, bell times, workload and availability before generating a publishable draft.');
      if (fingerprint(run.snapshot, row.snapshot) !== row.input_hash || run.result.input_hash !== row.input_hash ||
          !['FEASIBLE', 'OPTIMAL'].includes(run.result.status) || run.result.verified !== true ||
          verify(run.snapshot, run.result.entries, run.result.activities ?? []).length) {
        throw new InputError(invalidDraftMessage);
      }
      const published = now();
      await query(`UPDATE ${this.versions} SET status='superseded' WHERE workspace=$1 AND status='published'`, [row.workspace]);
      await query(`UPDATE ${this.versions} SET status='published', reviewer=$1, published=$2 WHERE id=$3`, [reviewer.trim(), published, id]);
      return { ...run, status: 'published' as const, published, reviewer: reviewer.trim() };
    });
  }

  async published(id: string) {
    const [row] = await this.db.read(query => query<RunRow>(`SELECT * FROM ${this.versions} WHERE workspace=$1 AND status='published'`, [id]));
    const run = row ? runResponse(row) : null;
    return run && !run.policy_errors.length ? run : null;
  }
}
