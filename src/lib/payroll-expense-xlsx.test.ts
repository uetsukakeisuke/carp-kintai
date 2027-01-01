import { describe, it, expect, vi } from 'vitest';
import { readFile, writeFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import { allocatePayrollExpenses, addPayrollExpenseColumn } from './payroll-expense-xlsx';
import type { ReportRow } from './calc';
import type { Claim } from './staff-expenses';
import { writeCells } from './xlsx';
vi.mock('server-only', () => ({}));
vi.mock('./db', () => ({ sql: vi.fn(), audit: vi.fn() }));
vi.mock('./expenses-data', () => ({ monthData: vi.fn() }));
vi.mock('./staff-expenses-data', () => ({ approvedClaims: vi.fn(), claimsReady: vi.fn(), legacyConflicts: vi.fn(), lateClaimConflicts: vi.fn() }));
import { buildReportXlsx } from './report';

const month='2026-12';
const row=(staffId:number, hourly=1200):ReportRow=>({staffId,store:'架空店舗',name:'架空 同姓同名',employment:'パート',days:2,regularMin:600,overtimeMin:60,hourly,commuteMeans:'電車',transport:100});
const rows=[row(1),row(1,1350),row(2),row(4)];
const base=(id:number,staff_id:number,amount:number, patch: Partial<Claim>={}):Claim=>({
 id,staff_id,staff_name:staff_id===3?'架空月給者':'架空 同姓同名',
 receipt_date:'2026-12-20',payee:'架空商店',category:'消耗品費',purpose:'架空申請',
 amount,payment_kind:'personal',status:'approved',pay_month:month,reject_reason:null,created_at:'2026-12-20',...patch,
});
const claims=[
 base(1,1,1200),base(2,1,1800,{category:'旅費交通費'}),
 base(3,2,725),
 base(4,1,9200,{payment_kind:'company'}),
 base(5,1,4000,{settled_at:'2026-12-25'}),
 base(6,1,5000,{status:'pending'}),base(7,2,6000,{status:'rejected'}),
 base(8,3,4100),base(9,2,8000,{pay_month:'2026-11'}),
 base(10,4,555,{payment_kind:'company'}),
];
const header={m:12,last:31,payM:1,payD:10};
const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const cellMap=(xml:string)=>new Map(Array.from(new DOMParser().parseFromString(xml,'application/xml').getElementsByTagNameNS(NS,'c')).map(c=>[c.getAttribute('r'),c]));
const val=(map:ReturnType<typeof cellMap>,ref:string)=>{const c=map.get(ref); const f=c?.getElementsByTagNameNS(NS,'f')[0];const v=c?.getElementsByTagNameNS(NS,'v')[0];const t=c?.getElementsByTagNameNS(NS,'t')[0];return f?'='+f.textContent:v?Number(v.textContent):t?t.textContent:null;};
const tpl=()=>readFile('templates/kyuyo_houkoku_template.xlsx').then(bytes=>JSZip.loadAsync(bytes));

describe('給与報告・立替精算の照合',()=>{
 it('同じ本人の時給別行は初回だけ、同姓同名でもIDで別の人に計上',()=>{
   const a=allocatePayrollExpenses(rows,month,claims);
   expect(a.amounts).toEqual([3000,null,725,0]);
   expect(a.matchedTotal).toBe(3725);
 });
 it('月給者・勤務記録のない人は一覧外で保持し合計が一致',()=>{
   const a=allocatePayrollExpenses(rows,month,claims);
   expect(a.unmatchedTotal).toBe(4100);
   expect(a.unmatched.map(x=>x.staff_id)).toEqual([3]);
   expect(a.matchedTotal+a.unmatchedTotal).toBe(7825);
 });
 it('承認前、却下、別月、法人カード、支払済みを今回精算には含めない',()=>{
   expect(allocatePayrollExpenses(rows,month,claims.slice(3,7)).matchedTotal).toBe(0);
   expect(allocatePayrollExpenses(rows,month,[claims[8]]).matchedTotal).toBe(0);
 });
 it('空の申請でも初回行は0で分割行は空、一覧外0',()=>{
   const a=allocatePayrollExpenses(rows,month,[]);
   expect(a.amounts).toEqual([0,null,0,0]);expect(a.unmatchedTotal).toBe(0);
 });
 it('給与行がない人の経費が失われない',()=>{
   const a=allocatePayrollExpenses([],month,claims);
   expect(a.matchedTotal).toBe(0); expect(a.unmatchedTotal).toBe(7825);
 });
 it('AB欄がひな形で利用済みなら上書き拒否',async()=>{
   const zip=await tpl();
   await writeCells(zip,'xl/worksheets/sheet1.xml',[['AB20',777]]);
   await expect(addPayrollExpenseColumn(zip,allocatePayrollExpenses(rows,month,claims),19,53)).rejects.toThrow('既に使用');
 });
 it('実際のExcelに正しい金額・欄名・独立した元式を保持',async()=>{
   const orig=await tpl(), bytes=await buildReportXlsx(rows,header,[],{month,claims});
   const zip=await JSZip.loadAsync(bytes);
   const main=cellMap(await zip.file('xl/worksheets/sheet1.xml')!.async('string'));
   expect(val(main,'AB17')).toBe('立替精算合計');
   expect(val(main,'AB18')).toBe('経費＋旅費（円）');
   expect([19,20,21,22,23].map(r=>val(main,'AB'+r))).toEqual([3000,null,725,0,null]);
   expect(val(main,'AB55')).toBe(4100);
   expect(val(main,'W19')).toBe('=M19+N19+O19+P19+Q19+V19');
   expect(val(main,'O19')).toBeNull();expect(val(main,'P19')).toBeNull();
   expect(val(main,'O17')).toBe(val(cellMap(await orig.file('xl/worksheets/sheet1.xml')!.async('string')),'O17'));
   const detail=cellMap(await zip.file('xl/worksheets/sheet4.xml')!.async('string'));
   expect([val(detail,'B9'),val(detail,'G9'),val(detail,'H9')]).toEqual([7825,3725,4100]);
   expect([val(detail,'F5'),val(detail,'F6'),val(detail,'F7'),val(detail,'F8')]).toEqual([1,2,3,4]);
   expect(val(detail,'H7')).toBe(4100);
   for(const p of ['xl/worksheets/sheet2.xml','xl/worksheets/sheet3.xml','xl/styles.xml']) expect(await zip.file(p)!.async('string')).toBe(await orig.file(p)!.async('string'));
   if(process.env.PAYROLL_TEST_XLSX)await writeFile(process.env.PAYROLL_TEST_XLSX,bytes);
 });
 it('非管理者出力は経費欄・詳細シートを作らず、元の幅のまま',async()=>{
   const zip=await JSZip.loadAsync(await buildReportXlsx(rows,header));
   const main=cellMap(await zip.file('xl/worksheets/sheet1.xml')!.async('string'));
   expect(val(main,'AB17')).toBeNull(); expect(val(main,'AB19')).toBeNull(); expect(zip.file('xl/worksheets/sheet4.xml')).toBeNull();
 });
});

it('深夜割増は既存P列、残業・経費の列は独立したまま',async()=>{
  const zip=await JSZip.loadAsync(await buildReportXlsx([{...rows[0],nightMin:240}],{m:1,last:31,payM:2,payD:10},[],{month,claims}));
  const main=cellMap(await zip.file('xl/worksheets/sheet1.xml')!.async('string'));
  expect(val(main,'P17')).toBe('深夜手当');
  expect(val(main,'P19')).toBe(1200);
  expect(val(main,'O19')).toBeNull();
  expect(val(main,'W19')).toBe('=M19+N19+O19+P19+Q19+V19');
  expect(val(main,'AB19')).toBe(3000);
});

it('Excelだけでも深夜手当の仮額と対象行が分かり、数値・式・ABを変えない',async()=>{
  const zip=await JSZip.loadAsync(await buildReportXlsx([{...rows[0],nightMin:90,nightEstimated:true}, {...rows[1],nightMin:30}],{m:1,last:31,payM:2,payD:10},[],{month,claims}));
  const main=cellMap(await zip.file('xl/worksheets/sheet1.xml')!.async('string'));
  expect(val(main,'F16')).toContain('給与確定前');
  expect(val(main,'P16')).toBe('※仮額あり');
  expect(val(main,'R16')).toBe('仮額行：P19');
  expect(val(main,'P17')).toBe('深夜手当');
  expect(val(main,'P19')).toBe(450);
  expect(val(main,'P20')).toBe(169);
  expect(val(main,'W19')).toBe('=M19+N19+O19+P19+Q19+V19');
  expect(val(main,'AB19')).toBe(3000);
});
it('仮額が無い場合、旧月や確定値に仮額警告を追加しない',async()=>{
  const zip=await JSZip.loadAsync(await buildReportXlsx(rows,header,[],{month,claims}));
  const main=cellMap(await zip.file('xl/worksheets/sheet1.xml')!.async('string'));
  expect(val(main,'F16')).toBeNull();
  expect(val(main,'P16')).toBeNull();
  expect(val(main,'R16')).toBeNull();
});
