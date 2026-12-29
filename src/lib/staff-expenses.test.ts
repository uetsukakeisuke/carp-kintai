import {describe,it,expect} from 'vitest';
import {cleanClaim,claimSummary,allowedPayMonth,payeeKey,type Claim} from './staff-expenses';
const valid={receipt_date:'2026-12-20',payee:'架空商店',category:'消耗品費',purpose:'清掃',amount:'1,200',payment_kind:'personal'};
const c=(id:number,kind:'personal'|'company',status:Claim['status']='approved',staff=1):Claim=>({id,staff_id:staff,staff_name:'架空'+staff,receipt_date:'2026-12-20',payee:'架空商店',category:'消耗品費',purpose:'清掃',amount:1200,payment_kind:kind,status,pay_month:'2026-12',reject_reason:null,created_at:'2026-12-20'});
describe('staff reimbursement',()=>{
 it('valid and normalized',()=>expect(cleanClaim(valid,'2026-12-28')).toMatchObject({ok:true,value:{amount:1200,payment_kind:'personal'}}));
 it('payment kind must not default to personal',()=>expect(cleanClaim({...valid,payment_kind:''},'2026-12-28').ok).toBe(false));
 it('company payment accepted but not reimbursed',()=>{expect(cleanClaim({...valid,payment_kind:'company'},'2026-12-28').ok).toBe(true);expect(claimSummary([c(1,'company')])).toMatchObject({company:1200,reimbursement:0})});
 it('pending and rejected excluded',()=>expect(claimSummary([c(1,'personal','pending'),c(2,'personal','rejected')]).reimbursement).toBe(0));
 it('approved personal only',()=>expect(claimSummary([c(1,'personal'),c(2,'company'),c(3,'personal','approved',2)])).toMatchObject({company:1200,reimbursement:2400,people:[{staff_id:1,reimbursement:1200,company:1200},{staff_id:2,reimbursement:1200,company:0}]}));
 it('settled reimbursement is zero due while retaining paid amount',()=>expect(claimSummary([{...c(1,'personal'),settled_at:'2026-12-28'}])).toMatchObject({reimbursement:0,settled:1200}));
 it('invalid amounts refused',()=>{for(const amount of ['0','-1','3.14','NaN','100000000'])expect(cleanClaim({...valid,amount},'2026-12-28').ok).toBe(false)});
 it('invalid date and future dates refused',()=>{for(const receipt_date of ['2026-02-31','2026-12-29',''])expect(cleanClaim({...valid,receipt_date},'2026-12-28').ok).toBe(false)});
 it('missing business purpose refused',()=>expect(cleanClaim({...valid,purpose:''},'2026-12-28').ok).toBe(false));
 it('normalizes obvious vendor differences',()=>expect(payeeKey(' ＡＢ Ｃ　')).toBe('abc'));
 it('previous month allowed through actual payday',()=>{expect(allowedPayMonth('2026-12','2027-01-10',10)).toBe(true);expect(allowedPayMonth('2026-12','2027-01-11',10)).toBe(false);expect(allowedPayMonth('2027-01','2027-01-11',10)).toBe(true);expect(allowedPayMonth('2027-02','2027-01-11',10)).toBe(false)});
});

describe('travel expense intake',()=>{
 const train={receipt_date:'2026-12-28',payee:'架空鉄道',claim_type:'travel',travel_kind:'鉄道',travel_from:'京都',travel_to:'新大阪',travel_direction:'往復',purpose:'客先打ち合わせ',amount:'1160',payment_kind:'personal'};
 it('records route and purpose using the existing travel expense category, without altering paid amount',()=>{
  expect(cleanClaim(train,'2026-12-29')).toMatchObject({ok:true,value:{payee:'架空鉄道',category:'旅費交通費',purpose:'【旅費：鉄道】京都 → 新大阪（往復）／目的：客先打ち合わせ',amount:1160,payment_kind:'personal'}});
 });
 it('company payment never creates a personal reimbursement',()=>{
  const r=cleanClaim({...train,payment_kind:'company'},'2026-12-29');
  expect(r).toMatchObject({ok:true,value:{payment_kind:'company',amount:1160}});
  if(r.ok)expect(claimSummary([{...c(1,'company'),...r.value}]).reimbursement).toBe(0);
 });
 it('requires a supported route category, to/from, direction, purpose and explicit payment method',()=>{
  for(const patch of [{travel_kind:'不明'},{travel_from:''},{travel_to:''},{travel_direction:'不明'},{purpose:''},{payment_kind:''},{amount:'0'},{receipt_date:'2026-12-30'}])expect(cleanClaim({...train,...patch},'2026-12-29').ok).toBe(false);
 });
 it('requires lodging detail and does not assume an allowance or multiply by nights',()=>{
  const lodging={...train,travel_kind:'宿泊',travel_detail:'架空ホテル 2泊',amount:'8800',payee:'架空ホテル'};
  expect(cleanClaim(lodging,'2026-12-29')).toMatchObject({ok:true,value:{category:'旅費交通費',amount:8800,purpose:'【旅費：宿泊】架空ホテル 2泊／目的：客先打ち合わせ'}});
  expect(cleanClaim({...lodging,travel_detail:''},'2026-12-29').ok).toBe(false);
 });
 it('forces the correct category and preserves old expense data',()=>{
  expect(cleanClaim({...train,category:'その他'},'2026-12-29')).toMatchObject({ok:true,value:{category:'旅費交通費'}});
  expect(cleanClaim({...valid,claim_type:'expense'},'2026-12-29')).toMatchObject({ok:true,value:{category:'消耗品費',purpose:'清掃'}});
  expect(cleanClaim({...valid,claim_type:'unknown'},'2026-12-29').ok).toBe(false);
 });
});

it('OCR候補を使った申請は照合の明示が必須',()=>{
 expect(cleanClaim({...valid,ocr_used:'1',ocr_confirmed:''},'2026-12-29').ok).toBe(false);
 expect(cleanClaim({...valid,ocr_used:'1',ocr_confirmed:'yes'},'2026-12-29').ok).toBe(true);
});
