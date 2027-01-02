import { beforeAll,afterAll,describe,it,expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { adminReceiptPayMonth } from './staff-expenses';

describe('admin date-to-period (UI/server shared)',()=>{
 it.each([
  ['2026-12-15','2027-01-02',10,'2026-12'],
  ['2026-12-31','2027-01-10',10,'2026-12'],
  ['2026-12-31','2027-01-11',10,'2027-01'],
  ['2027-01-01','2027-01-02',10,'2027-01'],
  ['2026-11-01','2027-01-02',10,'2027-01'],
  ['2027-02-01','2027-01-02',10,'2027-01'],
  ['2026-12-15','2027-01-02',0,'2027-01'],
  ['2027-01-31','2027-02-01',10,'2027-01'],
 ])('%s submitted on %s pay day %d → %s',(receipt,today,payDay,expected)=>{
  expect(adminReceiptPayMonth(receipt,today,payDay)).toBe(expected);
 });
});

const db=new PGlite();
const clock=async(date:string)=>db.exec(`create or replace function public.clock_timestamp() returns timestamptz language sql stable as $$select '${date}'::timestamptz$$; set search_path=public,pg_catalog`);
let seq=0;
const insert=(staff:number,date:string,adminMonth:string|null)=>db.query(
 `insert into staff_expense_claims(staff_id,receipt_date,payee,payee_key,category,purpose,amount,payment_kind,image_name,image_mime,image_data,image_hash,payment_method,admin_pay_month)
 values($1,$2,'架空','架空','消耗品費','試験',1000,'personal','r.png','image/png',decode('01','hex'),$3,'cash',$4)
 returning id,submission_month,admin_pay_month,to_char(created_at at time zone 'Asia/Tokyo','YYYY-MM-DD') as submitted_date`,
 [staff,date,'test-'+(++seq),adminMonth]);
beforeAll(async()=>{
 await db.exec("create table staff(id integer primary key,role text,active boolean);insert into staff values(1,'staff',true),(2,'admin',true),(3,'manager',true),(4,'admin',false);create table settings(id integer primary key,pay_day integer);insert into settings values(1,10)");
 for(const name of ['021_staff_expense_claims','030_expense_submission_month','032_admin_expense_pay_month'])await db.exec(readFileSync('db/migrations/'+name+'.sql','utf8'));
 await clock('2027-01-02 03:00:00+00');
},120000);
afterAll(async()=>db.close());
it('admin-only override preserves actual submission, approval targets December exactly; override immutable',async()=>{
 const row=(await insert(2,'2026-12-28','2026-12')).rows[0] as {id:number};
 expect(row).toMatchObject({submission_month:'2027-01',admin_pay_month:'2026-12',submitted_date:'2027-01-02'});
 await expect(db.query("update staff_expense_claims set status='approved',pay_month='2027-01',decided_by=2 where id=$1",[row.id])).rejects.toThrow(/constraint/);
 await db.query("update staff_expense_claims set status='approved',pay_month='2026-12',decided_by=2 where id=$1",[row.id]);
 await expect(db.query("update staff_expense_claims set admin_pay_month=null where id=$1",[row.id])).rejects.toThrow(/cannot be changed/);
 await expect(db.query("update staff_expense_claims set receipt_date='2026-12-29' where id=$1",[row.id])).rejects.toThrow(/cannot be changed/);
});
it('staff, managers and inactive admins cannot set the previous-month field',async()=>{
 for(const id of [1,3,4])await expect(insert(id,'2026-12-28','2026-12')).rejects.toThrow(/Invalid administrator expense month/);
 const staff=(await insert(1,'2026-12-28',null)).rows[0] as {id:number};
 expect(staff).toMatchObject({submission_month:'2027-01',admin_pay_month:null});
 await expect(db.query("update staff_expense_claims set status='approved',pay_month='2026-12',decided_by=2 where id=$1",[staff.id])).rejects.toThrow(/constraint/);
 await expect(db.query("update staff_expense_claims set admin_pay_month='2026-12' where id=$1",[staff.id])).rejects.toThrow(/cannot be changed/);
});
it('no arbitrary or closed month and no mismatch with receipt date, including after deadline',async()=>{
 for(const [receipt,month] of [['2026-11-28','2026-11'],['2027-01-01','2026-12'],['2026-12-28','2027-01']])await expect(insert(2,receipt,month)).rejects.toThrow(/Invalid administrator expense month/);
 await clock('2027-01-10 14:59:59+00');
 expect((await insert(2,'2026-12-01','2026-12')).rows[0]).toMatchObject({submitted_date:'2027-01-10'});
 await clock('2027-01-10 15:00:00+00');
 await expect(insert(2,'2026-12-01','2026-12')).rejects.toThrow(/Invalid administrator expense month/);
});
