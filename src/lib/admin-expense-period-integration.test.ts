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
import {submitClaim,adminClaims,approvedClaims,decideClaim,legacyConflicts} from './staff-expenses-data';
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
 expect((await decideClaim(2,id,'approved','2026-12','')).ok).toBe(false);
 expect((await decideClaim(2,id,'approved','2026-12','',true)).ok).toBe(false);
 expect((await decideClaim(2,id,'approved','2026-12','',false,true,'')).ok).toBe(false);
 expect((await decideClaim(2,id,'approved','2026-12','',false,true,'銀行・発行済報告・台帳照合済')).ok).toBe(true);
 const approvalAudit=await db.query("select detail from audit_log where action='staff_expense_decide' and detail->>'id'=$1",[String(id)]);
 expect(approvalAudit.rows).toEqual([{detail:{id,decision:'approved',month:'2026-12',admin_pay_month:'2026-12',prior_approval_checked:true,reason:'銀行・発行済報告・台帳照合済'}}]);
 expect(claimSummary(await approvedClaims('2026-12')).reimbursement).toBe(1500);
 expect(claimSummary(await approvedClaims('2027-01')).reimbursement).toBe(0);
 expect((await submitClaim(2,{...raw,payee:'架空管理者商店'},file(4),true)).ok).toBe(false);
});

it('Jan 10 admin prior-month pending, Jan 11 audited rejection then exactly one active current-month refile',async()=>{
 mocked.date='2027-01-10';
 await db.exec("create or replace function public.clock_timestamp() returns timestamptz language sql stable as $$select '2027-01-10 03:00:00+00'::timestamptz$$");
 const late={...raw,payee:'架空締切商店',amount:'1800'};
 const a=await submitClaim(2,late,file(9),true);expect(a.ok).toBe(true);
 if(!a.ok||!('id' in a))throw Error('not submitted');
 const id=a.id!;
 mocked.date='2027-01-11';
 await db.exec("create or replace function public.clock_timestamp() returns timestamptz language sql stable as $$select '2027-01-11 03:00:00+00'::timestamptz$$");
 expect(await adminClaims('2026-12')).toEqual(expect.arrayContaining([expect.objectContaining({id,status:'pending',admin_pay_month:'2026-12'})]));
 expect((await decideClaim(2,id,'approved','2026-12','')).ok).toBe(false);
 expect((await decideClaim(2,id,'approved','2027-01','')).ok).toBe(false);
 expect((await submitClaim(2,{...late,expense_target_month:'2027-01'},file(9),true)).ok).toBe(false);
 expect((await decideClaim(2,id,'rejected','2026-12','締後再申請')).ok).toBe(false);
 // A Jan10 normal/prior approval screen may have checked its own box. It must not authorize Jan11 rejection.
 expect((await decideClaim(2,id,'rejected','2026-12','締後再申請',false,true,'Jan10確認済')).ok).toBe(false);
 expect((await decideClaim(2,id,'rejected','2026-12','締後再申請',true)).ok).toBe(true);
 expect((await decideClaim(2,id,'rejected','2026-12','再処理',true)).ok).toBe(false);
 const ref=await submitClaim(2,{...late,expense_target_month:'2027-01'},file(9),true);expect(ref.ok).toBe(true);
 expect((await submitClaim(2,{...late,expense_target_month:'2027-01'},file(9),true)).ok).toBe(false);
 expect(await adminClaims('2026-12')).toEqual(expect.arrayContaining([expect.objectContaining({id,status:'rejected',pay_month:null,admin_pay_month:'2026-12',reject_reason:'締後再申請'})]));
 expect(await adminClaims('2027-01')).toEqual(expect.arrayContaining([expect.objectContaining({status:'pending',admin_pay_month:null,submission_month:'2027-01',amount:1800})]));
 const audit=await db.query("select detail from audit_log where action='staff_expense_decide' and detail->>'id'=$1",[String(id)]);
 expect(audit.rows).toEqual([{detail:{id,decision:'rejected',month:null,admin_pay_month:'2026-12',reason:'締後再申請',existing_payment_report_checked:true}}]);
 expect(claimSummary(await approvedClaims('2026-12')).reimbursement).toBe(1500);
});

it('admin prior-month transport receipt, staff ordinary month, duplicate old travel report blocks approval and export',async()=>{
 mocked.date='2027-01-02';
 await db.exec("create or replace function public.clock_timestamp() returns timestamptz language sql stable as $$select '2027-01-02 03:00:00+00'::timestamptz$$");
 const travel={...raw,receipt_date:'2026-12-27',claim_type:'travel',travel_kind:'鉄道',travel_from:'京都',travel_to:'新大阪',travel_direction:'往復',purpose:'客先打合せ',amount:'2320',payee:'架空鉄道'};
 const staff=await submitClaim(1,{...travel,payee:'架空スタッフ鉄道'},file(10));expect(staff.ok).toBe(true);
 const admin=await submitClaim(2,travel,file(11),true);expect(admin.ok).toBe(true);
 if(!admin.ok||!('id' in admin))throw Error('not submitted');const id=admin.id!;
 expect(await adminClaims('2026-12')).toEqual(expect.arrayContaining([expect.objectContaining({id,staff_id:2,status:'pending',submission_month:'2027-01',admin_pay_month:'2026-12',category:'旅費交通費',amount:2320,purpose:'【旅費：鉄道】京都 → 新大阪（往復）／目的：客先打合せ'})]));
 expect(await adminClaims('2027-01')).toEqual(expect.arrayContaining([expect.objectContaining({staff_id:1,status:'pending',submission_month:'2027-01',admin_pay_month:null,category:'旅費交通費',amount:2320})]));
 expect((await decideClaim(2,id,'approved','2027-01','',false,true,'照合')).ok).toBe(false);
 await db.query("insert into travel_reports(ym,person,lines) values('2026-12','管理架空',$1::jsonb)",[JSON.stringify([{date:'2026-12-27',amount:2320}])]);
 expect((await decideClaim(2,id,'approved','2026-12','',false,true,'照合')).ok).toBe(false);
 await db.exec("delete from travel_reports where ym='2026-12' and person='管理架空'");
 expect((await decideClaim(2,id,'approved','2026-12','',false,true,'銀行・発行済報告・経理台帳・旧旅費照合済')).ok).toBe(true);
 const claims=await approvedClaims('2026-12');expect(claims).toEqual(expect.arrayContaining([expect.objectContaining({id,category:'旅費交通費',amount:2320})]));
 expect((await legacyConflicts(claims)).map(c=>c.id)).not.toContain(id);
 await db.query("insert into travel_reports(ym,person,lines) values('2026-12','管理架空',$1::jsonb)",[JSON.stringify([{date:'2026-12-27',amount:2320}])]);
 expect((await legacyConflicts(claims)).map(c=>c.id)).toContain(id);
 await db.exec("delete from travel_reports where ym='2026-12' and person='管理架空'");
});
