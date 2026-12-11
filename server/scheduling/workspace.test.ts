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
  {hosted:true,enabled:false,demo:true}, {hosted:false,enabled:true,demo:true,classContinuity:true},
  {hosted:true,enabled:true,demo:true,classContinuity:false}, {hosted:true,enabled:true,demo:false,classContinuity:true},
])('initializes saved data, publication prerequisites and scheduling rules (%j)',async({hosted,enabled,demo,classContinuity})=>{
  const inputs = {...structuredClone(data),demo};
  const version = {...run,snapshot:inputs};
  document.documentElement.innerHTML = readFileSync(web+'index.html','utf8');
  const continuityRule = document.getElementById('class-continuity-rule')!;
  expect(continuityRule.hidden).toBe(true);
  const api = vi.fn(async(path:string) => {
    const value = path==='/api/catalog' ? {hosted,can_publish:enabled,class_continuity:classContinuity,terms:[],teachers:[],accounts:[{id:7,full_name:'School Teacher'}]} :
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
  expect(continuityRule.hidden).toBe(classContinuity !== true);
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

const publishedSnapshot = {
  ...structuredClone(data),period:'Frozen published term',
  teachers:[{id:'P1',name:'Published Teacher One'},{id:'P2',name:'Published Teacher Two'}],
  sections:[{id:'Class One',grade:7,room:'Computer Lab'},{id:'Class Two',grade:7,room:'Room B'}],
  loads:[{id:'A',teacher:'P1',section:'Class One',subject:'Published Science'},
    {id:'B',teacher:'P2',section:'Class Two',subject:'Published English'}],
};
const publishedVersion = {
  id:'published-fixture',status:'published',published:'2026-11-30T02:00:00Z',snapshot:publishedSnapshot,
  result:{verified:true,entries:[
    {load:'A',teacher:'P1',section:'Class One',subject:'Published Science',strand:'',day:'Mon',start:450,end:510,room:'Computer Lab',is_fixed:true},
    {load:'B',teacher:'P2',section:'Class Two',subject:'Published English',strand:'',day:'Tue',start:510,end:555,room:'Room B',is_fixed:false},
  ]},
};

it('starts both startup requests and keeps a published-view selection made while loading',async()=>{
  document.documentElement.innerHTML = readFileSync(web+'index.html','utf8');
  let finishCatalog!: (response: Response) => void;
  const catalog = new Promise<Response>(resolve => { finishCatalog = resolve; });
  const api = vi.fn(async(path:string) => {
    if(path==='/api/catalog') return catalog;
    const value = path==='/api/workspaces' ? [{id:'period',school_year:data.school_year,period:data.period}] :
      path==='/api/workspace?id=period' ? {id:'period',revision:'rev',data:structuredClone(data)} :
      path==='/api/runs?id=period' ? [] : path==='/api/published?id=period' ? publishedVersion : undefined;
    if(value===undefined) throw Error('Unexpected API call: '+path);
    return Response.json(value);
  });
  vi.stubGlobal('fetch',api);
  window.eval(['timetable.js','workspace.js','app.js'].map(f=>readFileSync(web+f,'utf8')).join('\n') + '\nshowView("teacher");');
  const started = api.mock.calls.map(([path]) => path);
  finishCatalog(Response.json({hosted:true,can_publish:true,terms:[],teachers:[],accounts:[]}));
  await vi.waitFor(()=>expect(document.querySelector('#saved-period option[value="period"]')).not.toBeNull());
  expect(started).toEqual(['/api/catalog','/api/workspaces']);
  expect(api.mock.calls.filter(([path])=>path==='/api/workspaces')).toHaveLength(1);
  expect(document.getElementById('teacher')?.hidden).toBe(false);
  await vi.waitFor(()=>expect(document.getElementById('teacher-detail')?.textContent).toContain('Frozen published term'));
});

async function openPublishedFixture(value:unknown) {
  document.documentElement.innerHTML = readFileSync(web+'index.html','utf8');
  const api=vi.fn(async(path:string, options?:RequestInit)=>{
    if (options?.method && options.method !== 'GET') throw Error('Published viewing must not change scheduling data.');
    const body=path==='/api/catalog'?{hosted:true,can_publish:true,terms:[],teachers:[],accounts:[]}:
      path==='/api/workspaces'?[{id:'period',revision:'rev',school_year:data.school_year,period:data.period},
        {id:'other',revision:'rev-2',school_year:data.school_year,period:'Another period'}]:
      path==='/api/workspace?id=period'?{id:'period',revision:'rev',data:structuredClone(data)}:
      path==='/api/workspace?id=other'?{id:'other',revision:'rev-2',data:{...structuredClone(data),period:'Another period'}}:
      path.startsWith('/api/runs?')?[]:path==='/api/published?id=period'?value:path==='/api/published?id=other'?null:undefined;
    if(body===undefined)throw Error('Unexpected API call: '+path);
    return new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
  });
  vi.stubGlobal('fetch',api);
  window.eval(['timetable.js','workspace.js','app.js'].map(f=>readFileSync(web+f,'utf8')).join('\n'));
  const link=document.querySelector('[data-view="teacher"]') as HTMLButtonElement;
  await vi.waitFor(()=>expect(document.querySelector('#saved-period option[value="period"]')).not.toBeNull());
  await vi.waitFor(()=>expect(link.disabled).toBe(false));
  link.click();
  await vi.waitFor(()=>expect(document.getElementById('teacher-detail')?.textContent).not.toContain('Loading the published timetable'));
  return api;
}

it('automatically refreshes the published timetable when opening another saved period',async()=>{
  const api=await openPublishedFixture(publishedVersion);
  (document.getElementById('saved-period') as HTMLSelectElement).value='other';
  document.getElementById('open-period')?.click();
  await vi.waitFor(()=>expect(document.getElementById('current-period-label')?.textContent).toContain('Another period'));
  await vi.waitFor(()=>expect(document.getElementById('teacher-detail')?.textContent).toContain('No timetable is published for this period'));
  expect(api.mock.calls.some(([path])=>path==='/api/published?id=other')).toBe(true);
});

it('filters the same frozen publication by every teacher or section without modifying inputs',async()=>{
  const api=await openPublishedFixture(publishedVersion);
  const pane=document.getElementById('teacher-detail')!;
  expect(pane.textContent).toContain('PUBLISHED · READ ONLY');
  expect(pane.textContent).toContain('Frozen published term');
  expect(pane.textContent).toContain('Philippine time');
  const grid=()=>document.getElementById('published-schedule')!;
  expect(grid().textContent).toContain('Class schedule');
  expect(grid().textContent).toContain('Published Science');
  expect(grid().textContent).toContain('Computer Lab · Fixed');
  expect(grid().textContent).not.toContain('Published English');
  let selector=document.getElementById('published-entity') as HTMLSelectElement;
  selector.value='Class Two';selector.dispatchEvent(new Event('change',{bubbles:true}));
  expect(grid().textContent).toContain('Published English');
  expect(grid().textContent).not.toContain('Published Science');
  (pane.querySelector('[data-published-audience="teacher"]') as HTMLButtonElement).click();
  expect(grid().textContent).toContain('Published Teacher One');
  selector=document.getElementById('published-entity') as HTMLSelectElement;
  selector.value='P2';selector.dispatchEvent(new Event('change',{bubbles:true}));
  expect(grid().textContent).toContain('Published Teacher Two');
  expect(grid().textContent).toContain('Room B');
  expect(grid().textContent).not.toContain('Mathematics');
  (pane.querySelector('[data-published-audience="section"]') as HTMLButtonElement).click();
  expect((document.getElementById('published-entity') as HTMLSelectElement).value).toBe('Class Two');
  expect(pane.querySelector('input,textarea,[data-save-working],#publish,#generate')).toBeNull();
  expect(api.mock.calls.some(([,options])=>options?.method==='POST')).toBe(false);
  expect((document.getElementById('period') as HTMLInputElement).value).toBe(data.period);
});

it.each([null,{...publishedVersion,status:'draft'}, {...publishedVersion,result:{...publishedVersion.result,verified:false}},
  {...publishedVersion,policy_errors:['Class gap: Class One on Mon, 08:00–09:00.']}])(
  'never substitutes a draft or unverifiable result for the published timetable (%j)',async(value)=>{
    await openPublishedFixture(value);
    const pane=document.getElementById('teacher-detail')!;
    expect(pane.querySelector('.timetable-sheet')).toBeNull();
    expect(pane.textContent).toContain(value?'could not be verified':'No timetable is published');
    expect(pane.textContent).not.toContain('Published Science');
  });
