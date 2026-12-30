import { describe,it,expect,beforeAll,afterAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { parseReceiptText } from './receipt-ocr-fields';
import { cleanClaim } from './staff-expenses';
const raw={receipt_date:'2026-12-28',payee:'架空商店',purpose:'備品',category:'消耗品費',amount:'1280',payment_kind:'personal'};
describe('card method and OCR',()=>{
 it('masked number / credit evidence becomes boolean only; not an inferred corporate card',()=>{
  for(const evidence of ['クレジットカード決済','カード番号 ****-****-****-1234','VISA','CREDIT CARD','CARD NUMBER 9999 8888 7777 6666']){
   const result=parseReceiptText('架空商店\n領収書\n2026年12月28日\n合計 ¥1,280\n'+evidence,'2026-12-30');
   expect(result).toMatchObject({cardPaymentHint:true,amount:1280,payee:'架空商店'});
   expect(JSON.stringify(result)).not.toMatch(/1234|9999|6666/);
  }
 });
 it('does not treat an ordinary cash receipt as card evidence',()=>expect(parseReceiptText('架空商店\n現金\n合計 ¥1,280','2026-12-30').cardPaymentHint).toBe(false));
 it('requires explicit card review; no payment classification guessed',()=>{
  expect(cleanClaim({...raw,card_hint:'1',payment_method:'personal_card'},'2026-12-30').ok).toBe(false);
  expect(cleanClaim({...raw,card_hint:'1',card_checked:'yes',payment_method:'personal_card'},'2026-12-30')).toMatchObject({ok:true,value:{payment_method:'personal_card',payment_kind:'personal',card_payment_hint:true}});
  expect(cleanClaim({...raw,payment_method:'company_card'},'2026-12-30').ok).toBe(false);
  expect(cleanClaim({...raw,payment_kind:'company',payment_method:'company_card'},'2026-12-30')).toMatchObject({ok:true,value:{payment_kind:'company',payment_method:'company_card'}});
 });
});
const db=new PGlite();
beforeAll(async()=>{
 await db.exec('create table staff(id integer primary key); insert into staff values(1);');
 await db.exec(await readFile('db/migrations/021_staff_expense_claims.sql','utf8'));
 await db.exec("insert into staff_expense_claims(staff_id,receipt_date,payee,payee_key,category,purpose,amount,payment_kind,image_name,image_mime,image_data,image_hash,status,pay_month,decided_by,created_at) values(1,'2026-12-20','架空','架空','消耗品費','試験',1200,'personal','r.png','image/png',decode('01','hex'),'old','approved','2026-12',1,'2026-12-20')");
 await db.exec(await readFile('db/migrations/030_expense_submission_month.sql','utf8'));
},120000);
afterAll(async()=>db.close(),120000);
describe('database immutable JST submission month',()=>{
 it('leaves preexisting approved expense untouched',async()=>{
  expect((await db.query("select pay_month,submission_month,payment_method from staff_expense_claims where image_hash='old'")).rows[0]).toEqual({pay_month:'2026-12',submission_month:null,payment_method:null});
 });
 it('computes actual server time, ignores supplied timestamps/closing month, disallows changes',async()=>{
  const r=await db.query("insert into staff_expense_claims(staff_id,receipt_date,payee,payee_key,category,purpose,amount,payment_kind,image_name,image_mime,image_data,image_hash,created_at,submission_month,payment_method) values(1,'2026-12-01','架空','架空','消耗品費','試験',1200,'personal','r.png','image/png',decode('02','hex'),'new','1999-01-01','2099-01','cash') returning id,submission_month, to_char(created_at at time zone 'Asia/Tokyo','YYYY-MM') as actual");
  const row=r.rows[0] as any; expect(row.actual).not.toBe('1999-01');expect(row.submission_month).toEqual(row.actual>='2027-01'?row.actual:null);
  await expect(db.query("update staff_expense_claims set submission_month='2099-01' where id=$1",[row.id])).rejects.toThrow(/cannot be changed/);
  await expect(db.query("update staff_expense_claims set created_at='1999-01-01' where id=$1",[row.id])).rejects.toThrow(/cannot be changed/);
 });
 it('exact JST boundary is Dec until 14:59:59 UTC, Jan at 15:00:00 UTC',async()=>{
  const r=await db.query("select to_char('2026-12-31 14:59:59+00'::timestamptz at time zone 'Asia/Tokyo','YYYY-MM') as before, to_char('2026-12-31 15:00:00+00'::timestamptz at time zone 'Asia/Tokyo','YYYY-MM') as after");expect(r.rows[0]).toEqual({before:'2026-12',after:'2027-01'});
 });
});
