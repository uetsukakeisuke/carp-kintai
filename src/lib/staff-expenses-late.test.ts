import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import type {Claim} from './staff-expenses';
const mocked=vi.hoisted(()=>({db:null as any}));
vi.mock('server-only',()=>({}));
vi.mock('./db',()=>({
 sql:Object.assign(async (parts:TemplateStringsArray,...args:unknown[])=>{
  const statement=parts.reduce((a,b,i)=>a+(i?'$'+i:'')+b,'');
  return (await mocked.db.query(statement,args)).rows;
 },{begin:async(fn:any)=>{
  await mocked.db.exec('begin;');
  try{const r=await fn(Object.assign(async (parts:TemplateStringsArray,...args:unknown[])=>{
   const statement=parts.reduce((a,b,i)=>a+(i?'$'+i:'')+b,'');
   return (await mocked.db.query(statement,args)).rows;
  },{json:(x:unknown)=>JSON.stringify(x)}));await mocked.db.exec('commit;');return r;}catch(e){await mocked.db.exec('rollback;');throw e;}
 }})
}));
import {lateClaimConflicts,revokeClaimApproval} from './staff-expenses-data';

const personal=(id:number,settled_at?:string):Claim=>({id,staff_id:1,staff_name:'架空スタッフ',receipt_date:'2026-12-20',payee:'架空商店',category:'消耗品費',purpose:'清掃',amount:1200,payment_kind:'personal',status:'approved',pay_month:'2026-12',reject_reason:null,created_at:'2026-12-20',settled_at});
const db=new PGlite();
beforeAll(async()=>{
 mocked.db=db;
 await db.exec("create table staff(id integer primary key); insert into staff values(1),(2); create table audit_log(actor_id int,action text,detail jsonb);");
 await db.exec(await readFile('db/migrations/021_staff_expense_claims.sql','utf8'));
 await db.query(`insert into staff_expense_claims(id,staff_id,receipt_date,payee,payee_key,category,purpose,amount,payment_kind,image_name,image_mime,image_data,image_hash,status,pay_month,decided_by) values(1,1,'2026-12-20','架空商店','架空商店','消耗品費','清掃',1200,'personal','fake.png','image/png',decode('01','hex'),'one','approved','2026-12',2)`);
});
afterAll(async()=>db.close());
describe('late claims against already approved reimbursement (real SQL, synthetic DB)',()=>{
 it('does not block when no conflicting claim exists',async()=>{
  expect(await lateClaimConflicts([personal(1)])).toEqual([]);
 });
 it('blocks a pending company-paid claim even if different receipt photo',async()=>{
  await db.query(`insert into staff_expense_claims(id,staff_id,receipt_date,payee,payee_key,category,purpose,amount,payment_kind,image_name,image_mime,image_data,image_hash) values(2,2,'2026-12-20','架空商店','架空商店','消耗品費','清掃',1200,'company','fake2.png','image/png',decode('02','hex'),'two')`);
  expect(await lateClaimConflicts([personal(1)])).toEqual([{id:1}]);
 });
 it('keeps settled claims out of unpaid export checks',async()=>expect(await lateClaimConflicts([personal(1,'2026-12-26')])).toEqual([]));
 it('clears only after the conflicting claim has been rejected',async()=>{
  await db.query("update staff_expense_claims set status='rejected',reject_reason='synthetic correction' where id=2");
  expect(await lateClaimConflicts([personal(1)])).toEqual([]);
 });
 it('ignores another vendor with the same date and amount',async()=>{
  await db.query("update staff_expense_claims set status='pending',payee='別の架空店',payee_key='別の架空店' where id=2");
  expect(await lateClaimConflicts([personal(1)])).toEqual([]);
 });
 it('admin can revoke an unpaid approved claim; audit is retained',async()=>{
  const r=await revokeClaimApproval(2,1,'架空：法人カードで支払済み');
  expect(r.ok).toBe(true);
  expect((await db.query("select status,pay_month,reject_reason from staff_expense_claims where id=1")).rows[0]).toMatchObject({status:'rejected',pay_month:null});
  expect((await db.query("select action from audit_log")).rows).toEqual([{action:'staff_expense_revoke'}]);
 });
 it('approved claims already marked paid cannot be revoked',async()=>{
  await db.query("update staff_expense_claims set status='approved',pay_month='2026-12',settled_at=now(),settled_by=2,settlement_ref='架空' where id=1");
  expect((await revokeClaimApproval(2,1,'架空の取消')).ok).toBe(false);
 });
});
