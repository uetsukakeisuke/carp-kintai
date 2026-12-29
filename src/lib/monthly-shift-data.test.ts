import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
const mock=vi.hoisted(()=>({db:null as unknown as PGlite}));
vi.mock('server-only',()=>({}));
vi.mock('./db',()=>{const tag=async(parts:TemplateStringsArray,...args:unknown[])=>{
const q=parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,'');
if(q.includes('pg_advisory_xact_lock')) return [];
return (await mock.db.query(q,args)).rows;
};return {sql:Object.assign(tag,{begin:async(fn:(t:typeof tag)=>Promise<unknown>)=>{await mock.db.exec('begin');try{const r=await fn(tag);await mock.db.exec('commit');return r;}catch(e){await mock.db.exec('rollback');throw e;}}}),audit:vi.fn()}});
vi.mock('./ledger',()=>({latestSnapshot:async()=>({id:1,orders:[],received_at:new Date('2027-01-11T00:00:00Z')})}));
vi.mock('./forecast-data',()=>({forecastParams:async()=>({ready:true,params:{shipLead:1,workdays:[1,2,3,4,5],minPeople:0}})}));
vi.mock('./kobo',()=>({buildReport:()=>({rows:[{line:1,qtyN:2,supDue:'2027-02-02',custDue:'2027-02-05',fromStock:false,toStock:false,received:false,delivered:false,orderNo:'TEST',part:'TEST-PART',customer:'TEST-CUSTOMER'}]})}));
import {monthlyDraftRun} from './monthly-shift-data';
describe('monthly draft SQL synthetic DB',()=>{
 beforeAll(async()=>{
  mock.db=await PGlite.create();
  for(const f of readdirSync('db/migrations').filter(f=>f.endsWith('.sql')).sort())await mock.db.exec(readFileSync('db/migrations/'+f,'utf8'));
  await mock.db.exec(`insert into stores(id,name,budget_weekday,budget_friday,budget_weekend) values(8001,'架空店舗',1200,1200,0);
  insert into staff(id,name,pin_hash,store_id) values(9001,'架空A','dummy',8001),(9002,'架空B','dummy',8001);
  insert into wage_rates(staff_id,effective_from,hourly) values(9001,'2026-01-01',1200),(9002,'2026-01-01',1000);
  insert into shift_hopes(staff_id,work_date,start_min,end_min) values(9001,'2027-02-02',480,1140),(9002,'2027-02-02',540,600);
  insert into hope_submissions(staff_id,year,month) values(9001,2027,2);`);
  vi.stubEnv('MONTHLY_DRAFT_ENABLED','1');vi.stubEnv('MONTHLY_DRAFT_STORE_ID','8001');
 },30000);
 afterAll(async()=>{await mock.db.close();vi.unstubAllEnvs()});
 it('11th saves one draft only, skips unsubmitted and preserves published as empty, repeat idempotent',async()=>{
  const t=new Date('2027-01-11T00:10:00Z');
  expect((await monthlyDraftRun(t)).status).toBe('draft');
  const rows=(await mock.db.query('select staff_id,start_min,end_min from shifts')).rows;
  expect(rows).toEqual([{staff_id:9001,start_min:540,end_min:600}]);
  expect((await mock.db.query('select * from published_shifts')).rows).toHaveLength(0);
  expect((await mock.db.query('select status,hope_open::text,hope_deadline::text from shift_periods')).rows).toEqual([{status:'draft',hope_open:'2027-01-01',hope_deadline:'2027-01-10'}]);
  expect((await monthlyDraftRun(t)).status).toBe('already');
  expect((await mock.db.query('select * from monthly_shift_runs')).rows).toHaveLength(1);
 });
 it('non-11th skips even if enabled',async()=>{expect((await monthlyDraftRun(new Date('2027-01-10T00:10:00Z'))).status).toBe('skipped')});
});
