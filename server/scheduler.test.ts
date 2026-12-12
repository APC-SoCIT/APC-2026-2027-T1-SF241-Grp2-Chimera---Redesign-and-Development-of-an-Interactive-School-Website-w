// Modified by: Jan Sultan (Date: 20261212): SC-95, staff access from the backend session cookie.
import request from 'supertest';
import { beforeEach,expect,it,vi } from 'vitest';
import {createSchedulerApi} from './scheduler.js';
import {fakeAuth,fakeSession,TEST_ORIGIN} from './auth/test-support.js';

const env={SCHEDULER_URL:'http://127.0.0.1:8766',SCHEDULER_INTERNAL_SECRET:'test-internal-secret-at-least-32-characters'};
const coordinator=fakeSession('academic_coordinator',{subject:'00000000-0000-4000-8000-0000000000cc'});
const auth=fakeAuth({sessions:{
  coordinator, teacher:fakeSession('teacher'), registrar:fakeSession('registrar'), admin:fakeSession('admin'),
  pending:fakeSession('academic_coordinator',{mustChangePassword:true}),
}});
const forward=vi.fn<typeof fetch>();
const app=()=>createSchedulerApi(env,auth.deps,forward);
const path='/api/scheduler?path='+encodeURIComponent('/api/workspaces');
const as=(label:string)=>auth.cookie(label);
beforeEach(()=>{
  vi.clearAllMocks();
  forward.mockImplementation(async()=>new Response(JSON.stringify([]),{headers:{'content-type':'application/json'}}));
});

it('serves only the empty shell and known assets without exposing scheduling data',async()=>{
  const shell=await request(app()).get('/api/scheduler?asset=index.html').expect(200);
  expect(shell.text).toContain('/api/scheduler?asset=portal.js');
  // Staff dashboard look and side panel bridge (Gian Mandac, 20261124)
  expect(shell.text).toContain('/api/scheduler?asset=portal.css');
  expect(shell.text).toContain('/api/scheduler?asset=portal-ui.js');
  const css=await request(app()).get('/api/scheduler?asset=portal.css').expect(200);
  expect(css.headers['content-type']).toContain('text/css');
  expect(shell.headers['content-security-policy']).toContain("frame-ancestors 'self'");
  await request(app()).get('/api/scheduler?asset=../../.env.local').expect(404);
  await request(app()).get(path).expect(401);
  // A bearer token is no longer accepted: only the HttpOnly session cookie.
  await request(app()).get(path).set('Authorization','Bearer old-supabase-token').expect(401);
  expect(forward).not.toHaveBeenCalled();
});
it.each(['teacher','registrar','admin','pending'])('blocks the non-coordinator session %s',async label=>{
  await request(app()).get(path).set('Cookie',as(label)).expect(403);
  expect(forward).not.toHaveBeenCalled();
});
it('verifies the session and current role before forwarding without browser credentials',async()=>{
  await request(app()).get(path).set('Cookie',as('coordinator')+'; private=secret').expect(200);
  const [url,options]=forward.mock.calls[0];
  expect(String(url)).toBe('http://127.0.0.1:8766/api/workspaces');
  expect(options?.headers).toEqual({'X-SNCS-Gateway':env.SCHEDULER_INTERNAL_SECRET,'X-SNCS-Local':'1','X-SNCS-Actor':coordinator.subject,'X-SNCS-Role':'academic_coordinator'});
  expect(options?.redirect).toBe('error');
});
it('rejects unknown or revoked sessions and auth outages without calling Python',async()=>{
  await request(app()).get(path).set('Cookie',as('revoked')).expect(401);
  const broken=createSchedulerApi(env,()=>{throw new Error('database offline');},forward);
  await request(broken).get(path).set('Cookie',as('coordinator')).expect(503);
  expect(forward).not.toHaveBeenCalled();
});
it('forwards coordinator saves and frozen exports while preserving status and content',async()=>{
  const route='/api/scheduler?path='+encodeURIComponent('/api/save');
  await request(app()).post(route).set('Cookie',as('coordinator')).set('Origin',TEST_ORIGIN).send({data:{period:'test'}}).expect(200);
  expect(Buffer.from(forward.mock.calls[0][1]?.body as Buffer).toString()).toContain('"period":"test"');
  forward.mockResolvedValueOnce(new Response('day,start\nMon,07:30',{headers:{'content-type':'text/csv','content-disposition':'attachment; filename="schedule.csv"'}}));
  const exported=await request(app()).get('/api/scheduler?path='+encodeURIComponent('/api/export?id=run&format=csv')).set('Cookie',as('coordinator')).expect(200);
  expect(exported.text).toContain('Mon,07:30');expect(exported.headers['content-disposition']).toContain('schedule.csv');
});
it('rejects foreign-origin or origin-less writes and arbitrary proxy destinations',async()=>{
  await request(app()).post('/api/scheduler?path=%2Fapi%2Fsave').set('Cookie',as('coordinator')).set('Origin','https://foreign.example').send({}).expect(403);
  await request(app()).post('/api/scheduler?path=%2Fapi%2Fsave').set('Cookie',as('coordinator')).send({}).expect(403);
  await request(app()).get('/api/scheduler?path=https://foreign.example').set('Cookie',as('coordinator')).expect(400);
  await request(app()).get('/api/scheduler?path=%2Fapi%2Funknown').set('Cookie',as('coordinator')).expect(404);
  expect(forward).not.toHaveBeenCalled();
});
it('accepts every origin listed in ALLOWED_ORIGINS exactly',async()=>{
  const listed=fakeAuth({allowedOrigins:'https://sncs.example,https://preview-1.sncs.example',sessions:{coordinator}});
  const gateway=createSchedulerApi(env,listed.deps,forward);
  for (const origin of ['https://sncs.example','https://preview-1.sncs.example'])
    await request(gateway).post('/api/scheduler?path=%2Fapi%2Fsave').set('Cookie',listed.cookie('coordinator')).set('Origin',origin).send({}).expect(200);
  await request(gateway).post('/api/scheduler?path=%2Fapi%2Fsave').set('Cookie',listed.cookie('coordinator')).set('Origin','https://preview-2.sncs.example').send({}).expect(403);
});
it('reports a disconnected Python service without exposing request contents or secrets',async()=>{
  forward.mockRejectedValueOnce(new Error(env.SCHEDULER_INTERNAL_SECRET));
  const result=await request(app()).get(path).set('Cookie',as('coordinator')).expect(503);
  expect(result.body.error).toContain('unavailable');expect(JSON.stringify(result.body)).not.toContain(env.SCHEDULER_INTERNAL_SECRET);
});

it('takes the audited actor from the session and ignores forged browser actor and role headers',async()=>{
  await request(app()).post('/api/scheduler?path=%2Fapi%2Fgenerate').set('Cookie',as('coordinator')).set('Origin',TEST_ORIGIN)
    .set('X-SNCS-Actor','forged-account').set('X-SNCS-Role','admin').send({}).expect(200);
  expect(forward.mock.calls[0][1]?.headers).toMatchObject({'X-SNCS-Actor':coordinator.subject,'X-SNCS-Role':'academic_coordinator'});
});

it.each(['/api/published?id=period','/api/run?id=draft','/api/export?id=published&format=csv'])(
  'denies ordinary Teachers the full coordinator timetable API (%s)',async(route)=>{
    await request(app()).get('/api/scheduler?path='+encodeURIComponent(route)).set('Cookie',as('teacher')).expect(403);
    expect(forward).not.toHaveBeenCalled();
  });
