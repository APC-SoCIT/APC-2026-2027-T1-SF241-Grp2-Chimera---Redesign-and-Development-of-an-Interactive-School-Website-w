import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { spawn } from 'node:child_process';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const local={};
for(const name of ['.env','.env.local']) {
  const path=resolve(root,name);
  if(existsSync(path)) Object.assign(local,parseEnv(readFileSync(path,'utf8')));
}
// Deployment/process variables take priority; .env.local overrides legacy .env.
const watch = process.argv.includes('--watch');
const env={NODE_ENV:watch?'development':'production',...local,...process.env};
if (watch) {
  const server=spawn(process.execPath,['--import','tsx','--watch','server/index.ts'],{cwd:root,env,stdio:'inherit',windowsHide:true});
  server.on('error',()=>{console.error('Could not start the school backend. Install the locked dependencies.');process.exitCode=1;});
  server.on('exit',code=>{process.exitCode=code??1;});
  process.on('SIGINT',()=>server.kill());
  process.on('SIGTERM',()=>server.kill());
} else {
  const entry=resolve(root,'dist-server/server/index.js');
  if(!existsSync(entry)) throw new Error('Run pnpm build before starting the school app.');
  Object.assign(process.env,env);
  process.chdir(root);
  await import(pathToFileURL(entry).href);
}
