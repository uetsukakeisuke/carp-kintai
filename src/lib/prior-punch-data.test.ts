import {beforeAll,afterAll,it,expect,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
const mock=vi.hoisted(()=>({db:null as any,now:{date:'2026-12-29',minute:600}}));
vi.mock('server-only',()=>({}));
vi.mock('./time',async orig=>({...await orig<typeof import('./time')>(),jstParts:()=>mock.now}));
vi.mock('./db',()=>{const q:any=async(parts:TemplateStringsArray,...args:unknown[])=>{const text=parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,'');return (await mock.db.query(text,args)).rows.map((row:Record<string,unknown>)=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k,k==='work_date'&&v instanceof Date?v.toISOString().slice(0,10):v])));};return {sql:q,audit:vi.fn()};});
import {unresolvedPriorPunches} from './prior-punch-data';
const db=new PGlite();
beforeAll(async()=>{mock.db=db;await db.exec(`create table punches(id bigserial primary key,staff_id int,store_id int,work_date date,kind text,minute int,via text,original_minute int,correction_reason text,face text,voided bool default false);create table correction_requests(id bigserial primary key,staff_id int,work_date date,kind text,minute int,status text);
 insert into punches(staff_id,store_id,work_date,kind,minute,via) values
 (1,1,'2026-12-05','in',1143,'mobile'),(1,1,'2026-12-06','in',540,'mobile'),(1,1,'2026-12-06','out',1020,'mobile'),
 (1,1,'2026-12-28','in',1320,'mobile'),(2,2,'2026-12-04','in',540,'mobile');`);},30000);
afterAll(async()=>await db.close());
it('実際のSQL取得は対象スタッフのみ・古い打刻も検出・正常日を除外',async()=>{
 expect((await unresolvedPriorPunches(1)).map(x=>x.date)).toEqual(['2026-12-28','2026-12-05']);
 expect((await unresolvedPriorPunches(2)).map(x=>x.date)).toEqual(['2026-12-04']);
});
it('5時前に継続する前日勤務は今回の勤務日として除外',async()=>{
 mock.now={date:'2026-12-29',minute:240};
 expect((await unresolvedPriorPunches(1)).map(x=>x.date)).toEqual(['2026-12-05']);
 mock.now={date:'2026-12-29',minute:300};
 expect((await unresolvedPriorPunches(1)).map(x=>x.date)).toEqual(['2026-12-28','2026-12-05']);
});
it('有効な承認待ちだけを区別、承認済みフラグだけでは解決扱いしない',async()=>{
 await db.exec("insert into correction_requests(staff_id,work_date,kind,minute,status) values(1,'2026-12-05','out',1200,'pending'),(2,'2026-12-04','out',900,'approved')");
 expect((await unresolvedPriorPunches(1)).find(x=>x.date==='2026-12-05')?.pending).toBe(true);
 expect((await unresolvedPriorPunches(2))[0].pending).toBe(false);
 await db.exec("insert into punches(staff_id,work_date,kind,minute,via) values(1,'2026-12-05','out',1200,'correction')");
 expect((await unresolvedPriorPunches(1)).map(x=>x.date)).toEqual(['2026-12-28']);
});
