import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { expect, it } from 'vitest';
import { postgresSchedulerDatabase } from './database.js';
import { coordinatorDemoData } from './demo.js';
import { fingerprint } from './input.js';
import { Conflict, SchedulerStore } from './store.js';
import { solve } from './solver.js';

it('reads the legacy Python snapshot hash for whole-valued floats and Unicode', () => {
  const snapshot = '{"teacher":"Dela Peña","n60":1.0}';
  const legacy = createHash('sha256').update('{"n60": 1.0, "teacher": "Dela Peña"}').digest('hex');
  expect(fingerprint(JSON.parse(snapshot), snapshot)).toBe(legacy);
});

it('uses private PostgreSQL tables and rolls back a rejected publication', async () => {
  const database = new PGlite();
  try {
    await database.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
    await database.exec(await readFile('supabase/migrations/20261122100625_add_private_scheduler_version_storage.sql', 'utf8'));
    const client = { query: database.query.bind(database), release: () => {} };
    const pool = { query: client.query, connect: async () => client } as unknown as Pool;
    const store = new SchedulerStore(postgresSchedulerDatabase(pool, 'fixture'));
    const data = { ...coordinatorDemoData(), confirmed: true };
    expect(await store.health()).toMatchObject({ storage: 'supabase', project: 'fixture' });
    const saved = await store.save(data, null);
    const first = await store.generate(saved.id, saved.revision, 10);
    await store.publish(first.id, 'Fixture coordinator');
    const second = await store.generate(saved.id, saved.revision, 10);
    await store.save({ ...data, max_per_day: 2 }, saved.revision);
    await expect(store.publish(second.id, 'Fixture coordinator')).rejects.toBeInstanceOf(Conflict);
    expect(await store.published(saved.id)).toMatchObject({ id: first.id, status: 'published' });
    expect(await store.run(second.id)).toMatchObject({ status: 'draft', snapshot: data });
    await database.exec('SET ROLE authenticated;');
    await expect(database.query('SELECT * FROM sncs_scheduler.runs')).rejects.toThrow(/permission denied/);
  } finally { await database.close(); }
}, 25_000);

it('keeps a valid draft regardless of how CP-SAT reports optimality', async () => {
  const data = { ...coordinatorDemoData(), max_per_day: 2, spread_lessons: true };
  const result = await solve(data, 10);
  expect(result).toMatchObject({ verified: true, quality: { extra_same_day_meetings: 0 } });
  expect(result.entries).toHaveLength(12);
}, 15_000);

it('reports infeasibility when individually valid loads compete for the same teacher', async () => {
  const data = coordinatorDemoData();
  data.day_plans = [];
  data.unavailable = [];
  data.subjects = [data.subjects[0]];
  data.requirements = data.sections.map((section, index) => ({
    id: 'REQ-' + index, section: section.id, subject: data.subjects[0].id, strand: '', n60: 1, n45: 0,
  }));
  data.loads = data.requirements.map((row, index) => ({ ...row, id: 'LOAD-' + index, teacher: 'T01' }));
  data.bells = ['7-8', '9-10'].map(group => ({ group, days: 'Mon', kind: 'Class', start: '07:00', end: '08:00' }));
  const result = await solve(data, 10);
  expect(result.report.errors).toEqual([]);
  expect(result).toMatchObject({ status: 'INFEASIBLE', entries: [], explanation: expect.arrayContaining([
    expect.stringContaining('G7 Demo A'), expect.stringContaining('G9 Demo B'),
  ]) });
}, 15_000);
