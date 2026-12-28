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
