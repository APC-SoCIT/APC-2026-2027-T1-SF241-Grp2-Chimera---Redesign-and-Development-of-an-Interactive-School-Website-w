import type { Request, Response } from 'express';
import { coordinatorDemoData } from './demo.js';
import { clock, emptyData, InputError, integer, isObject, type Meeting } from './input.js';
import { coordinatorStartingTimes } from './school-day.js';
import { maxSolveSeconds } from './solver.js';
import type { SchedulerStore } from './store.js';
import { validate } from './validation.js';
import { readWorkbook } from './workbook.js';

function upload(req: Request): Buffer {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new InputError('The request must contain at most 5 MB.');
  return req.body;
}

function jsonPayload(req: Request): Record<string, unknown> {
  if (!req.is('application/json')) throw new InputError('Use a JSON request.');
  let payload: unknown;
  try {
    payload = JSON.parse(upload(req).toString('utf8'), (_key, value) => {
      if (typeof value === 'number' && !Number.isFinite(value)) throw new InputError('Non-finite numbers are not allowed.');
      return value;
    });
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('Provide a valid JSON request.');
  }
  if (!isObject(payload)) throw new InputError('The request must be a JSON object.');
  return payload;
}

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new InputError('Choose a saved period or schedule version.');
  return value;
}

function csv(entries: Meeting[]) {
  const columns = ['load', 'teacher', 'subject', 'section', 'strand', 'day', 'start', 'end'] as const;
  const rows = [columns.join(',')];
  for (const entry of entries) {
    rows.push(columns.map(column => {
      let value = column === 'start' || column === 'end' ? clock(entry[column]) : entry[column];
      if (/^\s*[=+\-@]/.test(value)) value = "'" + value;
      return /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
    }).join(','));
  }
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}

export async function handleSchedulerAction(store: SchedulerStore, target: URL, req: Request, res: Response) {
  const { pathname, searchParams } = target;
  if (req.method === 'GET') {
    const id = searchParams.get('id') || '';
    switch (pathname) {
      case '/api/health': res.json(await store.health()); return;
      case '/api/workspaces': res.json(await store.workspaces()); return;
      case '/api/workspace': res.json(await store.workspace(id)); return;
      case '/api/demo': res.json(coordinatorDemoData()); return;
      case '/api/empty': res.json(emptyData()); return;
      case '/api/coordinator-times': res.json(coordinatorStartingTimes()); return;
      case '/api/runs': res.json(await store.runs(id)); return;
      case '/api/run': res.json(await store.run(id)); return;
      case '/api/published': res.json(await store.published(id)); return;
      case '/api/export': {
        const run = await store.run(id);
        if (searchParams.get('format') === 'csv') {
          if (run.policy_errors.length) {
            throw new InputError('This historical result exceeds the confirmed 5:00 PM cutoff. Generate a new schedule from corrected inputs.');
          }
          res.attachment('schedule.csv').type('text/csv').send(csv(run.result.entries));
        } else res.attachment('schedule-version.json').json(run);
        return;
      }
    }
  } else if (req.method === 'POST') {
    if (pathname === '/api/import') {
      const data = await readWorkbook(upload(req));
      res.json({ data, report: validate(data).report });
      return;
    }
    const payload = jsonPayload(req);
    switch (pathname) {
      case '/api/save': res.json(await store.save(payload.data, payload.revision)); return;
      case '/api/manual-load': {
        const addRequirement = Object.hasOwn(payload, 'add_requirement') ? payload.add_requirement : false;
        res.json(await store.saveLoad(payload.data, payload.revision, payload.load, payload.editing_id, addRequirement));
        return;
      }
      case '/api/validate':
        if (!Object.hasOwn(payload, 'data')) throw new InputError('Provide a scheduling dataset.');
        res.json(validate(payload.data).report);
        return;
      case '/api/generate': {
        const seconds = integer(Object.hasOwn(payload, 'seconds') ? payload.seconds : 10, 1, 300);
        const controller = new AbortController();
        const disconnect = () => controller.abort();
        res.once('close', disconnect);
        try {
          res.json(await store.generate(identifier(payload.id), payload.revision, Math.min(seconds, maxSolveSeconds), controller.signal));
        } finally { res.removeListener('close', disconnect); }
        return;
      }
      case '/api/publish': res.json(await store.publish(identifier(payload.id), payload.reviewer)); return;
    }
  }
  res.status(404).json({ error: 'Scheduling action not found.' });
}
