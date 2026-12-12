import { mkdir, copyFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const target = resolve(process.argv[2] || '.local/scheduler-vercel');
await mkdir(resolve(target, 'api'), { recursive: true });
await mkdir(resolve(target, 'scheduler'), { recursive: true });
await mkdir(resolve(target, 'scheduler/certs'), { recursive: true });
await copyFile('services/scheduler/certs/supabase-root-2021.crt', resolve(target, 'scheduler/certs/supabase-root-2021.crt'));
for (const file of ['index.py']) await copyFile(`services/scheduler/hosting/api/${file}`, resolve(target, 'api', file));
for (const file of ['requirements.txt', 'vercel.json']) await copyFile(`services/scheduler/hosting/${file}`, resolve(target, file));
for (const file of ['app.py', 'domain.py', 'class_continuity.py', 'rooms.py', 'school_day.py', 'manual_load.py', 'workbook.py', 'postgres_store.py', 'schema.sql']) {
  await copyFile(`services/scheduler/${file}`, resolve(target, 'scheduler', file));
}
await writeFile(resolve(target, '.python-version'), '3.12\n');
console.log('Staged scheduler source without local databases or client files: ' + target);
