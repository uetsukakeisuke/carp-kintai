import {beforeAll,afterAll,it,expect,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const mocked=vi.hoisted(()=>({db:null as any,date:'2027-01-02'}));
vi.mock('server-only',()=>({}));
vi.mock('./time',async orig=>({...await orig<typeof import('./time')>(),jstParts:()=>({date:mocked.date,minute:1})}));
vi.mock('./db',()=>{
 const query=async(parts:TemplateStringsArray,...args:unknown[])=>{
  const statement=parts.reduce((a,b,i)=>a+(i?'$'+i:'')+b,'');
  const result=await mocked.db.query(statement,args);
  // Match production postgres date OID 1082 decoder (date-only strings).
  return result.rows.map((r:Record<string,unknown>)=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,(k==='receipt_date'||k==='day')&&v instanceof Date?v.toISOString().slice(0,10):v])));
 };
 return {sql:Object.assign(query,{begin:async(fn:any)=>{
  await mocked.db.exec('begin');
  try{const r=await fn(Object.assign(query,{json:(x:unknown)=>JSON.stringify(x)}));await mocked.db.exec('commit');return r;}
  catch(e){await mocked.db.exec('rollback');throw e;}
 }})};
});
import {submitClaim,adminClaims,approvedClaims,decideClaim} from './staff-expenses-data';
import {claimSummary} from './staff-expenses';
const db=new PGlite();
beforeAll(async()=>{
 mocked.db=db;
 await db.exec("create table staff(id integer primary key,name text,role text,active boolean);insert into staff values(1,'架空スタッフ','staff',true),(2,'管理架空','admin',true);create table settings(id integer primary key,pay_day integer);insert into settings values(1,10);create table audit_log(actor_id int,action text,detail jsonb);create table expense_items(day date,amount int,payee text);create table travel_reports(ym text,person text,lines jsonb);");
 for(const name of ['021_staff_expense_claims','030_expense_submission_month','032_admin_expense_pay_month'])await db.exec(readFileSync('db/migrations/'+name+'.sql','utf8'));
 await db.exec("create function public.clock_timestamp() returns timestamptz language sql stable as $$select '2027-01-02 03:00:00+00'::timestamptz$$; set search_path=public,pg_catalog");
},120000);
afterAll(async()=>db.close());
const raw={receipt_date:'2026-12-25',payee:'架空商店',purpose:'備品',category:'消耗品費',amount:'1500',payment_kind:'personal',payment_method:'cash',expense_target_month:'2026-12'};
const file=(byte:number)=>new File([new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,byte])],'receipt.png',{type:'image/png'});
it('actual submission, admin list, approval and export inputs separate December from January',async()=>{
 expect((await submitClaim(1,raw,file(1))).ok).toBe(true);
 expect((await submitClaim(1,raw,file(2),true)).ok).toBe(false);
 expect((await submitClaim(2,{...raw,expense_target_month:'2027-01'},file(3),true)).ok).toBe(false);
 const r=await submitClaim(2,{...raw,payee:'架空管理者商店'},file(4),true);
 expect(r.ok).toBe(true);
 if(!r.ok||!('id'in r))throw Error('not submitted');
 const id=r.id!;
 expect(await adminClaims('2026-12')).toMatchObject([{id,staff_id:2,submission_month:'2027-01',admin_pay_month:'2026-12',status:'pending'}]);
 expect(await adminClaims('2027-01')).toMatchObject([{staff_id:1,submission_month:'2027-01',admin_pay_month:null,status:'pending'}]);
 expect((await decideClaim(2,id,'approved','2027-01','',)).ok).toBe(false);
 expect((await decideClaim(2,id,'approved','2026-12','',)).ok).toBe(true);
 expect(claimSummary(await approvedClaims('2026-12')).reimbursement).toBe(1500);
 expect(claimSummary(await approvedClaims('2027-01')).reimbursement).toBe(0);
 expect((await submitClaim(2,{...raw,payee:'架空管理者商店'},file(4),true)).ok).toBe(false);
});
