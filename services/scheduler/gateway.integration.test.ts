// Modified by: Jan Sultan (Date: 20261212): SC-95, the gateway authenticates the backend session cookie.
import {afterAll,beforeAll,expect,it} from 'vitest';
import request from 'supertest';
import {spawn,type ChildProcess} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,sep} from 'node:path';
import {createSchedulerApi} from '../../server/scheduler.js';
import {fakeAuth,fakeSession,TEST_ORIGIN} from '../../server/auth/test-support.js';

let python:ChildProcess,directory:string,port:number;
const secret='synthetic-gateway-secret-at-least-32-characters';
const auth=fakeAuth({sessions:{coordinator:fakeSession('academic_coordinator',{subject:'00000000-0000-4000-8000-0000000000cc'})}});
beforeAll(async()=>{
  directory=await mkdtemp(resolve(tmpdir(),'sncs-gateway-test-'));
  const code="import sys;from app import Store,make_server;s=make_server(Store(sys.argv[1]),0,sys.argv[2]);print(s.server_port,flush=True);s.serve_forever()";
  python=spawn('python',['-u','-c',code,resolve(directory,'test.sqlite3'),secret],{cwd:resolve('services/scheduler'),windowsHide:true});
  port=await new Promise<number>((done,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Python test service did not start')),10_000);
    python.once('error',error=>{clearTimeout(timer);reject(error);});
    python.stdout!.once('data',chunk=>{clearTimeout(timer);done(Number(String(chunk).trim()));});
    python.once('exit',code=>{if(!port){clearTimeout(timer);reject(new Error('Python test service exited: '+code));}});
  });
},15_000);
afterAll(async()=>{
  if(python && python.exitCode===null){const exited=new Promise<void>(done=>python.once('exit',()=>done()));python.kill();await exited;}
  if(directory){
    if(!resolve(directory).startsWith(resolve(tmpdir())+sep))throw new Error('Unexpected temporary directory');
    await rm(directory,{recursive:true,force:true});
  }
});

it('runs coordinator save, generation, immutable read and export through the real Python service',async()=>{
  const app=createSchedulerApi({SCHEDULER_URL:`http://127.0.0.1:${port}`,SCHEDULER_INTERNAL_SECRET:secret},auth.deps);
  const get=(path:string)=>request(app).get('/api/scheduler').query({path}).set('Cookie',auth.cookie('coordinator'));
  const post=(path:string,payload:unknown)=>request(app).post('/api/scheduler').query({path}).set('Cookie',auth.cookie('coordinator')).set('Origin',TEST_ORIGIN).send(payload);
  await get('/api/health').expect(200,{status:'ready',service:'scheduler'});
  const catalog=await get('/api/catalog').expect(200);
  expect(catalog.body.class_continuity).toBe(true);
  const demo=await get('/api/demo').expect(200);
  const saved=await post('/api/save',{data:demo.body}).expect(200);
  const run=await post('/api/generate',{...saved.body,seconds:3}).expect(200);
  expect(run.body.result.verified).toBe(true);expect(run.body.result.entries).toHaveLength(12);
  const frozen=await get('/api/run?id='+run.body.id).expect(200);
  expect(frozen.body.snapshot).toEqual(demo.body);
  const csv=await get('/api/export?id='+run.body.id+'&format=csv').expect(200);
  expect(csv.headers['content-disposition']).toContain('schedule.csv');expect(csv.text).toContain('teacher,subject,section');
},15_000);
