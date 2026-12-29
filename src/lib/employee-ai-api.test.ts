import { beforeAll,afterAll,beforeEach,it,expect,vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
const mock=vi.hoisted(()=>({db:null as any}));
vi.mock('server-only',()=>({}));
vi.mock('./time',async orig=>({...await orig<typeof import('./time')>(),jstParts:()=>({date:'2026-12-30',minute:900})}));
vi.mock('./db',()=>{
 const make=(d:any)=>async(parts:TemplateStringsArray,...args:unknown[])=>{
  const q=parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,'');
  return (await d.query(q,args)).rows;
 };
 const sql:any=(parts:TemplateStringsArray,...args:unknown[])=>make(mock.db)(parts,...args);
 sql.begin=(f:any)=>mock.db.transaction(async(tx:any)=>f(make(tx)));
 return {sql};
});
import { employeeRead,employeeRange,hashEmployeeKey,issueEmployeeKey,revokeEmployeeKey,employeeKeys } from './employee-ai-api';
import { GET } from '../app/api/v1/me/attendance/route';
const db=new PGlite();
const a='ckme_'+ 'a'.repeat(43),b='ckme_'+ 'b'.repeat(43),expired='ckme_'+ 'c'.repeat(43),revoked='ckme_'+ 'd'.repeat(43),inactive='ckme_'+ 'e'.repeat(43),notAllowed='ckme_'+ 'f'.repeat(43);
const request=(token:string|null=a,query='?date=2026-12-29',method='GET')=>new Request('https://example.test/api/v1/me/attendance'+query,{method,headers:token?{authorization:'Bearer '+token}:{}});
beforeAll(async()=>{
 mock.db=db;
 await db.exec(`create role anon;create role authenticated;
 create table staff(id int primary key,name text,active bool);
 create table punches(id bigserial primary key,staff_id int,work_date date,kind text,minute int,via text,original_minute int,voided bool default false,face text,photo text);
 create table published_shifts(staff_id int,work_date date,start_min int,end_min int,parts jsonb);
 insert into staff values(1,'Synthetic A',true),(2,'Synthetic B',true),(3,'Synthetic C',false),(4,'Synthetic D',true);
 insert into punches(staff_id,work_date,kind,minute,via,face,photo) values
 (1,'2026-12-29','in',210,'mobile','PRIVATE_FACE','PRIVATE_PHOTO'),(1,'2026-12-29','out',270,'mobile',null,null),(1,'2026-12-29','in',780,'mobile',null,null),(1,'2026-12-29','out',900,'mobile',null,null),
 (2,'2026-12-29','in',500,'mobile',null,null),(2,'2026-12-29','out',1000,'mobile',null,null),(1,'2026-12-30','in',540,'mobile',null,null),(1,'2026-12-30','out',1020,'auto',null,null);
 insert into published_shifts values(1,'2026-12-29',210,900,null),(2,'2026-12-29',500,1000,null);
 `);
 await db.exec(readFileSync('db/migrations/025_employee_ai_api.sql','utf8'));
 for(const [token,id,provider,exp,rev] of [[a,1,'company_claude',false,false],[b,2,'private_muse',false,false],[expired,1,'company_claude',true,false],[revoked,1,'company_claude',false,true],[inactive,3,'company_claude',false,false],[notAllowed,4,'company_claude',false,false]] as const){
 await db.query(`insert into employee_ai_api_keys(staff_id,provider,key_hash,prefix,created_by,created_at,expires_at,revoked_at) values($1,$2,$3,$4,1,now()-interval '2 days',now()+case when $5 then interval '-1 day' else interval '14 days' end,case when $6 then now() else null end)`,[id,provider,hashEmployeeKey(token),token.slice(0,12),exp,rev]);}
},30000);
beforeEach(async()=>{
 process.env.EMPLOYEE_AI_API_ENABLED='1';
 process.env.EMPLOYEE_AI_API_ALLOWED_STAFF_IDS='1,2,3';
 process.env.EMPLOYEE_AI_CLAUDE_VERIFIED='1';
 process.env.EMPLOYEE_AI_MUSE_VERIFIED='1';
 await db.exec("update employee_ai_api_keys set window_count=0,window_start=now()");
});
afterAll(async()=>{await db.close();delete process.env.EMPLOYEE_AI_API_ENABLED;delete process.env.EMPLOYEE_AI_API_ALLOWED_STAFF_IDS;delete process.env.EMPLOYEE_AI_CLAUDE_VERIFIED;delete process.env.EMPLOYEE_AI_MUSE_VERIFIED;});
it('returns only A, totals split shifts and never leaks staff names or photos',async()=>{
 const r=await GET(request());expect(r.status).toBe(200);expect(r.headers.get('cache-control')).toContain('no-store');
 const data=await r.json();expect(data.days[0].attendance.work_minutes).toBe(180);expect(data.days[0].attendance.segments.length).toBe(2);
 expect(data.days[0].shift).toEqual([{start:'03:30',end:'15:00',parts:null}]);
 expect(JSON.stringify(data)).not.toMatch(/Synthetic|PRIVATE|staff_id|key_hash|face|photo|salary/);
});
it('separate Muse key sees only B',async()=>{const r=await GET(request(b));expect(r.status).toBe(200);expect((await r.json()).days[0].shift[0].start).toBe('08:20');});
it.each([null,'ck_12345678901234567890123456789012',expired,revoked,inactive,notAllowed])('rejects missing/old/revoked/expired/inactive/not allowed token',async token=>expect((await employeeRead(request(token))).status).toBe(401));
it.each(['?date=2026-12-29&staff_id=2','?date=2026-12-29&date=2026-12-30','?date=2026-02-30','?from=2026-01-01&to=2026-03-01','?from=2026-12-30&to=2026-12-29','?date=2026-12-29&from=2026-12-29','?token=abc','?date=0001-01-01','?date=2028-01-01','?date=2024-01-01'])('rejects spoofed identity or invalid query %s',async q=>expect((await GET(request(a,q))).status).toBe(400));
it('write methods rejected',async()=>expect((await employeeRead(request(a,'?date=2026-12-29','POST'))).status).toBe(405));
it('disabled feature: no access',async()=>{process.env.EMPLOYEE_AI_API_ENABLED='0';expect((await GET(request())).status).toBe(404);});
it('provider unchecked or disabled: no access',async()=>{delete process.env.EMPLOYEE_AI_MUSE_VERIFIED;expect((await GET(request(b))).status).toBe(401);expect(await issueEmployeeKey(1,2,'private_muse')).toBe(null);});
it('staff allowlist also controls issuance',async()=>{expect(await issueEmployeeKey(1,4,'company_claude')).toBe(null);});
it('rate limit 60 per hour enforced',async()=>{await db.query('update employee_ai_api_keys set window_count=60 where key_hash=$1',[hashEmployeeKey(a)]);expect((await GET(request())).status).toBe(429);});
it('audit successful scope, never stores token or data',async()=>{await GET(request());const r=await db.query('select from_date::text,to_date::text from employee_ai_api_access order by id desc limit 1');expect(r.rows[0]).toEqual({from_date:'2026-12-29',to_date:'2026-12-29'});});
it('provisional out is clearly not complete',async()=>{const r=await GET(request(a,'?date=2026-12-30'));const d=(await r.json()).days[0];expect(d.attendance.provisional_out).toBe(true);expect(d.attendance.complete).toBe(false);});
it('RLS and privilege isolation',async()=>{const t=await db.query("select relrowsecurity from pg_class where relname in ('employee_ai_api_keys','employee_ai_api_access')");expect(t.rows).toEqual([{relrowsecurity:true},{relrowsecurity:true}]);const r=await db.query("select has_table_privilege('anon','employee_ai_api_keys','SELECT') as a, has_table_privilege('authenticated','employee_ai_api_access','SELECT') as b");expect(r.rows[0]).toEqual({a:false,b:false});});
it('rotation and revocation: new secret hash only, legacy old key immediately denied',async()=>{
 const key=await issueEmployeeKey(1,1,'company_claude');expect(key).toMatch(/^ckme_/);
 if(!key)throw new Error('No generated key');
 expect((await GET(request(a))).status).toBe(401);expect((await GET(request(key))).status).toBe(200);
 const record=(await employeeKeys()).find(k=>k.staff_id===1&&k.provider==='company_claude'&&!k.revoked_at)!;
 expect(JSON.stringify(record)).not.toContain(key);expect(await revokeEmployeeKey(record.id)).toBe(true);
 expect((await GET(request(key))).status).toBe(401);
});
