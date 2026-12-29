import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync,readdirSync} from 'node:fs';
const mock=vi.hoisted(()=>({db:null as unknown as PGlite,queries:0}));
vi.mock('server-only',()=>({}));
vi.mock('./db',()=>({sql:async(parts:TemplateStringsArray,...args:unknown[])=>{mock.queries++;return (await mock.db.query(parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,''),args)).rows},audit:vi.fn()}));
import {attendanceBudget} from './attendance-budget-data';
describe('attendance budget read-only SELECT on migrated database',()=>{
  beforeAll(async()=>{
    mock.db=await PGlite.create();
    for(const file of readdirSync('db/migrations').filter(f=>f.endsWith('.sql')).sort())await mock.db.exec(readFileSync('db/migrations/'+file,'utf8'));
    await mock.db.exec(`insert into stores(id,name,budget_weekday,budget_friday,budget_weekend) values(8001,'架空店舗A',10000,15000,20000),(8002,'架空店舗B',1,2,3);
    insert into staff(id,name,store_id,pin_hash,pay_type) values(9001,'架空A',8001,'dummy','hourly'),(9002,'架空B',8002,'dummy','hourly'),(9003,'架空C',8001,'dummy','monthly'),(9004,'架空D',8001,'dummy','hourly');
    insert into wage_rates(staff_id,effective_from,hourly) values(9001,'2026-01-01',1200),(9001,'2026-12-15',1500),(9002,'2026-01-01',1300),(9003,'2026-01-01',1000);
    insert into shifts(staff_id,store_id,work_date,start_min,end_min) values(9001,8001,'2026-12-01',540,1020),(9001,8001,'2026-12-30',540,1020),(9003,8001,'2026-12-01',540,1020),(9002,8002,'2026-12-01',540,1020),(9004,8001,'2026-12-25',540,1020);
    insert into published_shifts(staff_id,store_id,work_date,start_min,end_min) values(9001,8001,'2026-12-01',540,600);
    insert into daily_budgets(store_id,work_date,amount) values(8001,'2026-12-04',0),(8002,'2026-12-04',999999);
    insert into punches(staff_id,store_id,work_date,kind,minute,voided) values
      (9001,8001,'2026-12-01','in',540,false),(9001,8001,'2026-12-01','out',600,false),(9001,8001,'2026-12-01','out',1000,true),
      (9002,8001,'2026-12-02','in',540,false),(9002,8001,'2026-12-02','out',600,false),
      (9002,8002,'2026-12-03','in',540,false),(9002,8002,'2026-12-03','out',660,false),
      (9001,null,'2026-12-29','in',540,false),(9003,8001,'2026-12-02','in',540,false),(9003,8001,'2026-12-02','out',600,false),
      (9004,8001,'2026-12-28','in',540,false),(9004,8001,'2026-12-28','out',600,false);`);
  },30000);
  afterAll(async()=>{await mock.db.close()});
  const store={id:8001,budget_weekday:10000,budget_friday:15000,budget_weekend:20000};
  it('calculates with active plans, null/home and explicit store punches, missing wages and voids correctly',async()=>{
    const q=mock.queries;
    const actual=await attendanceBudget('2026-12',store,{date:'2026-12-29',minute:720});
    expect(mock.queries-q).toBe(1);expect(actual.actual).toBe(1200+1300+4500);
    expect(actual.monthPlan).toBe(8700+10875);expect(actual.planThrough).toBe(8700);expect(actual.publishedMonth).toBe(1200);expect(actual.publishedThrough).toBe(1200);expect(actual.budgetThrough).toBe(375000);
    expect(actual.budget).toBe(395000);expect(actual.live).toBe(1);expect(actual.missingRate).toBe(1);expect(actual.planMissingRate).toBe(1);
    expect((await mock.db.query('select count(*)::int n from punches')).rows[0]).toEqual({n:12});
  });
  it('future month has no elapsed dates or future punch cost',async()=>{
    const actual=await attendanceBudget('2027-01',store,{date:'2026-12-29',minute:720});
    expect(actual.actualThrough).toBeNull();expect(actual.actual).toBe(0);
  });
});
