import {afterAll,beforeAll,expect,it,vi} from 'vitest';
import request from 'supertest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,sep} from 'node:path';
import ExcelJS from 'exceljs';
import {createBackendApp} from '../../server/backend.js';
import {workbookType} from '../../server/scheduling/workbook.js';

const { role } = vi.hoisted(() => ({ role: vi.fn() }));
vi.mock('@supabase/supabase-js',()=>({createClient:vi.fn(()=>({
  auth:{getUser:async()=>({data:{user:{id:'synthetic-coordinator'}},error:null})},
  rpc:role,
}))}));
let directory:string;
beforeAll(async()=>{
  directory=await mkdtemp(resolve(tmpdir(),'sncs-gateway-test-'));
  role.mockResolvedValue({data:'academic_coordinator',error:null});
});
afterAll(async()=>{
  if(directory){
    if(!resolve(directory).startsWith(resolve(tmpdir())+sep))throw new Error('Unexpected temporary directory');
    await rm(directory,{recursive:true,force:true});
  }
});

function gateway(database: string) {
  const app=createBackendApp({NODE_ENV:'test',SUPABASE_URL:'https://example.supabase.co',
    SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',SCHEDULER_DB:resolve(directory,database),APP_ORIGIN:'http://localhost:5173'});
  const get=(path:string)=>request(app).get('/api/scheduler').query({path}).set('Authorization','Bearer synthetic-session');
  const post=(path:string,payload:unknown)=>request(app).post('/api/scheduler').query({path}).set('Authorization','Bearer synthetic-session').send(payload);
  return { app, get, post };
}

it('runs coordinator save, WASM generation, immutable read and export inside the website server',async()=>{
  const { app, get, post } = gateway('generate.sqlite3');
  const readiness = await request(app).get('/api/health').expect(200);
  expect(readiness.body).toMatchObject({ schedulerConfigured: true, enrollmentConfigured: false });
  await request(app).get('/api/enrollment/config').expect(503);
  const shell = await request(app).get('/api/scheduler?asset=index.html').expect(200);
  expect(shell.text).toContain('<option value="60">');
  expect(shell.text).not.toContain('<option value="300">');
  await get('/api/health').expect(200,{status:'ready',service:'scheduler'});
  const demo=await get('/api/demo').expect(200);
  const saved=await post('/api/save',{data:demo.body}).expect(200);
  const run=await post('/api/generate',{...saved.body,seconds:10}).expect(200);
  expect(run.body.result.verified).toBe(true);expect(run.body.result.entries).toHaveLength(12);
  expect(run.body.result.activities).toHaveLength(30);
  const frozen=await get('/api/run?id='+run.body.id).expect(200);
  expect(frozen.body.snapshot).toEqual(demo.body);
  const csv=await get('/api/export?id='+run.body.id+'&format=csv').expect(200);
  expect(csv.headers['content-disposition']).toContain('schedule.csv');expect(csv.text).toContain('teacher,subject,section');
  await post('/api/publish',{id:run.body.id,reviewer:'Fixture'}).expect(400);
  await get('/api/published?id='+saved.body.id).expect(200, 'null');
},15_000);

it('imports an Excel preview without evaluating editable formulas or saving a period',async()=>{
  const { app, get } = gateway('workbook.sqlite3');
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Teachers').addRows([
    ['Teaching loads'],
    ['Teacher ID','Full Name','Regular Load Limit (min/week)','Also Teaches Elementary?','Other Assignments'],
    ['T01','Demo Teacher',1500,'No',''],
  ]);
  book.addWorksheet('Sections').addRows([
    ['Grade Level','Section','Strand(s)','Adviser','Recess Group'], [7,'Demo A','','Demo Teacher',{formula:'1+1',result:2}],
  ]);
  book.addWorksheet('Subjects').addRows([['Subject','Grade Level','Type','Strand (if strand subject)'],['Math',7,'Core','']]);
  book.addWorksheet('Teaching Loads').addRows([
    ['Teacher','Subject','Grade','Section','Strand Only (combined classes)','60-min meetings / week','45-min meetings / week','Weekly Minutes','Check'],
    ['Demo Teacher','Math',{formula:'7',result:7},'Demo A','',{formula:'1+1',result:2},1,{formula:'2*60+45',result:165},'OK'],
    [null,null,null,null,null,null,null,{formula:'1+1',result:2},null],
  ]);
  const bells=book.addWorksheet('Bell Schedule');
  bells.addRows([['Grade Group','Days','Slot','Type','Start Time','End Time','Minutes'],
    ['7-8','Mon','First','Class',new Date(Date.UTC(1899,11,30,7,30)),8.5/24,{formula:'60',result:60}]]);
  bells.getCell('E2').numFmt='hh:mm';
  book.addWorksheet('Unavailable Times').addRow(['Teacher','Day','Start Time','End Time','Reason']);
  const content = Buffer.from(await book.xlsx.writeBuffer());
  const importRoute = '/api/scheduler?path=%2Fapi%2Fimport';
  const upload = (body:Buffer) => request(app).post(importRoute).set('Authorization','Bearer synthetic-session').type(workbookType).send(body);
  await request(app).post(importRoute).type(workbookType).send(content).expect(401);
  await upload(Buffer.from('invalid workbook')).expect(400);
  const preview = await upload(content).expect(200);
  expect(preview.body.data.loads).toHaveLength(1);
  expect(preview.body.data.loads[0]).toMatchObject({_row:2,teacher:'T01',n60:'=1+1',n45:1});
  expect(preview.body.data.bells[0]).toMatchObject({start:'07:30',end:'08:30'});
  expect(preview.body.report.errors).toEqual(expect.arrayContaining([expect.objectContaining({code:'NUMBER',field:'n60'})]));
  await get('/api/workspaces').expect(200,[]);
},15_000);

it('rejects stale and unauthorized writes and preserves a publication after failed regeneration',async()=>{
  const { get,post } = gateway('publication.sqlite3');
  const demo = (await get('/api/demo').expect(200)).body;
  demo.confirmed = true;
  const saved = (await post('/api/save',{data:demo}).expect(200)).body;
  role.mockResolvedValueOnce({data:'teacher',error:null});
  await post('/api/generate',{...saved,seconds:10}).expect(403);
  const original = (await post('/api/generate',{...saved,seconds:10}).expect(200)).body;
  await post('/api/publish',{id:original.id,reviewer:'Fixture'}).expect(200);
  const candidate = structuredClone(demo);
  candidate.bells[0].end='17:30';
  const current = (await post('/api/save',{data:candidate,revision:saved.revision}).expect(200)).body;
  await post('/api/save',{data:demo,revision:saved.revision}).expect(409);
  await post('/api/generate',{...saved,seconds:10}).expect(409);
  const failed = (await post('/api/generate',{...current,seconds:10}).expect(200)).body;
  expect(failed).toMatchObject({status:'failed',result:{status:'INVALID_INPUT',entries:[]}});
  await post('/api/publish',{id:failed.id,reviewer:'Fixture'}).expect(400);
  const published = await get('/api/published?id='+saved.id).expect(200);
  expect(published.body).toMatchObject({id:original.id,status:'published',snapshot:demo});
},15_000);

it('uses the same validation for manual entries and rejects an overlapping invalid update',async()=>{
  const {get,post} = gateway('manual.sqlite3');
  const demo = (await get('/api/demo').expect(200)).body;
  const saved = (await post('/api/save',{data:demo}).expect(200)).body;
  const row = demo.loads[0];
  const update = {data:demo,revision:saved.revision,editing_id:row.id,load:{...row,section:'G7 Demo A',allocation:'fixed'}};
  const result = await post('/api/manual-load',update).expect(200);
  expect(result.body).toMatchObject({load:{id:row.id,section:'G7 Demo A'},data:{confirmed:false}});
  await post('/api/manual-load',{...update,revision:result.body.revision,data:result.body.data,load:{...update.load,n60:'=2'}}).expect(422);
  const stored = await get('/api/workspace?id='+saved.id).expect(200);
  expect(stored.body.revision).toBe(result.body.revision);
},15_000);
