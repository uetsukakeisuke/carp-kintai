import {describe,it,expect} from 'vitest';
import JSZip from 'jszip';
import {readFileSync} from 'node:fs';
import {addStaffExpenseSheet} from './staff-expense-xlsx';
import type {Claim} from './staff-expenses';
const row=(id:number,kind:'personal'|'company',status:Claim['status']='approved'):Claim=>({id,staff_id:1,staff_name:'架空A',receipt_date:'2026-12-20',payee:'架空店',category:'消耗品費',purpose:'備品',amount:1200,payment_kind:kind,status,pay_month:'2026-12',reject_reason:null,created_at:'2026-12-20'});
describe('expense sheet',()=>{
 it('adds separate sheet, original 3 worksheets are unchanged, company card gives zero reimbursement',async()=>{
  const z=await JSZip.loadAsync(readFileSync('templates/kyuyo_houkoku_template.xlsx'));
  const old=await Promise.all([1,2,3].map(i=>z.file('xl/worksheets/sheet'+i+'.xml')!.async('string')));
  await addStaffExpenseSheet(z,'2026-12',[row(1,'personal'),row(2,'company'),row(3,'personal','pending')]);
  const xml=await z.file('xl/worksheets/sheet4.xml')!.async('string');
  expect(xml).toContain('r="B5"><v>1200</v>');expect(xml).toContain('r="C5"><v>1200</v>');expect(xml).toContain('r="I10"><v>0</v>');expect(xml).not.toContain('r="A11"');
  expect(await z.file('xl/workbook.xml')!.async('string')).toContain('スタッフ立替経費');
  expect(await Promise.all([1,2,3].map(i=>z.file('xl/worksheets/sheet'+i+'.xml')!.async('string')))).toEqual(old);
 });
 it('re-export is independent and never marks paid',async()=>{const a=await JSZip.loadAsync(readFileSync('templates/kyuyo_houkoku_template.xlsx')),b=await JSZip.loadAsync(readFileSync('templates/kyuyo_houkoku_template.xlsx'));const v=[row(1,'personal')];await addStaffExpenseSheet(a,'2026-12',v);await addStaffExpenseSheet(b,'2026-12',v);expect(await a.file('xl/worksheets/sheet4.xml')!.async('string')).toBe(await b.file('xl/worksheets/sheet4.xml')!.async('string'));expect(v[0].status).toBe('approved')});
});

it('travel uses a single staff receipt export with route information and does not modify the legacy travel worksheet',async()=>{
 const z=await JSZip.loadAsync(readFileSync('templates/kyuyo_houkoku_template.xlsx'));
 const before=await z.file('xl/worksheets/sheet3.xml')!.async('string');
 const travel={...row(1,'personal'),category:'旅費交通費' as const,payee:'架空鉄道',purpose:'【旅費：鉄道】京都 → 新大阪（往復）／目的：客先打ち合わせ',amount:1160};
 await addStaffExpenseSheet(z,'2026-12',[travel,{...travel,id:2,payment_kind:'company',amount:500}]);
 const xml=await z.file('xl/worksheets/sheet4.xml')!.async('string');
 expect(xml).toContain('旅費交通費');expect(xml).toContain('京都 → 新大阪');expect(xml).toContain('r="B5"><v>1160</v>');expect(xml).toContain('r="I10"><v>0</v>');
 expect(await z.file('xl/worksheets/sheet3.xml')!.async('string')).toBe(before);
});
