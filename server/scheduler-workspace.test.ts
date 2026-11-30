// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';

const web = 'services/scheduler/web/';
const data = {
  schema_version:1, school_year:'2026-2027', period:'UI regression fixture', demo:true, confirmed:true, max_per_day:1,
  teachers:[{id:'T1',name:'Fictional Teacher',limit:1500,extra_minutes:0,approved_overload:0}],
  sections:[{id:'S1',grade:7,strands:'',room:'Room A'}],
  subjects:[{id:'Mathematics',grade:7,kind:'Core'}],
  requirements:[{id:'R1',section:'S1',subject:'Mathematics',n60:1,n45:0}],
  loads:[{id:'L1',teacher:'T1',section:'S1',subject:'Mathematics',n60:1,n45:0}],
  bells:[{group:'7-8',kind:'Class',label:'Period 1',days:'Mon-Fri',start:'07:30',end:'08:30'}],
  unavailable:[],rooms_enabled:true,rooms:[{id:'Room A',kind:'Classroom'}],fixed_meetings:[],
};
const run = {
  id:'run-fixture',status:'draft',generated_by:'verified-account-fixture',snapshot:data,
  result:{verified:true,status:'OPTIMAL',entries:[{load:'L1',teacher:'T1',section:'S1',subject:'Mathematics',strand:'',day:'Mon',start:450,end:510,room:'Room A',is_fixed:false}]},
};
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML=''; });

it.each([
  {hosted:true,enabled:false,demo:true}, {hosted:false,enabled:true,demo:true},
  {hosted:true,enabled:true,demo:true}, {hosted:true,enabled:true,demo:false},
])('initializes saved data and publication prerequisites (%j)',async({hosted,enabled,demo})=>{
  const inputs = {...structuredClone(data),demo};
  const version = {...run,snapshot:inputs};
  document.documentElement.innerHTML = readFileSync(web+'index.html','utf8');
  const api = vi.fn(async(path:string) => {
    const value = path==='/api/catalog' ? {hosted,can_publish:enabled,terms:[],teachers:[],accounts:[{id:7,full_name:'School Teacher'}]} :
      path==='/api/workspaces' ? [{id:'period',revision:'rev',school_year:data.school_year,period:data.period}] :
      path.startsWith('/api/workspace?') ? {id:'period',revision:'rev',data:inputs} :
      path.startsWith('/api/runs?') ? [{id:run.id,created:'2026-11-29T00:00:00Z',status:'draft',solver:'OPTIMAL'}] :
      path.startsWith('/api/run?') ? version : null;
    if(value===null) throw Error('Unexpected UI API call: '+path);
    return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
  });
  vi.stubGlobal('fetch',api);
  window.eval(['timetable.js','workspace.js','app.js'].map(f=>readFileSync(web+f,'utf8')).join('\n'));
  await vi.waitFor(()=>expect(document.querySelector('#saved-period option[value="period"]')).not.toBeNull());
  expect(api.mock.calls[0][0]).toBe('/api/catalog');
  expect(document.querySelector('#seconds option:last-child')?.getAttribute('value')).toBe(hosted?'240':'300');
  expect(document.getElementById('save-state')?.textContent).toBe(hosted?'Saved to school database':'Saved on this computer');
  (document.querySelector('[data-table="teachers"]') as HTMLButtonElement).click();
  expect(document.getElementById('school-link-editor')?.hidden).toBe(!hosted);
  if(hosted) expect(document.querySelector('[data-account-link]')?.textContent).toContain('School Teacher');
  (document.querySelector('[data-view="review"]') as HTMLButtonElement).click();
  (document.getElementById('versions') as HTMLSelectElement).value=run.id;
  document.getElementById('open-version')?.click();
  await vi.waitFor(()=>expect(document.getElementById('draft-schedule')?.textContent).toContain('Mathematics'));
  if(hosted){
    expect(document.getElementById('run-detail')?.textContent).toContain('verified-account-fixture');
    expect(document.getElementById('publish-help')?.textContent).toContain(!enabled?'authority is awaiting confirmation':demo?'Demo schedules cannot be published':'link every teacher');
    expect((document.getElementById('publish') as HTMLButtonElement).disabled).toBe(true);
  }
});
