import { CATEGORIES, TRAVEL_KINDS, isDay, isYm, type Category } from './expenses';
export const PAYMENT_METHOD_LABELS={cash:'個人現金',personal_card:'個人カード',personal_other:'その他の個人立替',company_card:'法人カード',company_other:'会社現金・その他会社払い'} as const;
export type PaymentMethod=keyof typeof PAYMENT_METHOD_LABELS;
export type PaymentKind = 'personal'|'company';
export type ClaimStatus = 'pending'|'approved'|'rejected';
export type Claim = {id:number;staff_id:number;staff_name:string;receipt_date:string;payee:string;category:Category;purpose:string;amount:number;payment_kind:PaymentKind;status:ClaimStatus;pay_month:string|null;reject_reason:string|null;created_at:Date|string;settled_at?:Date|string|null;duplicate?:boolean;submission_month?:string|null;admin_pay_month?:string|null;card_payment_hint?:boolean;payment_method?:PaymentMethod|null};
export type ClaimInput = {receipt_date:string;payee:string;payee_key:string;category:Category;purpose:string;amount:number;payment_kind:PaymentKind;card_payment_hint:boolean;payment_method:PaymentMethod|null};
const clean=(v:unknown,n:number)=>typeof v==='string'?v.trim().replace(/[\r\n\t]+/g,' ').slice(0,n):'';
export const payeeKey=(v:string)=>v.normalize('NFKC').toLowerCase().replace(/[\s　]+/g,'');
export function cleanClaim(raw:Record<string,unknown>, today:string):{ok:true;value:ClaimInput}|{ok:false;error:string}{
 if(raw.ocr_used==='1'&&raw.ocr_confirmed!=='yes')return {ok:false,error:'自動入力した内容を領収書と照合してください'};
 if(raw.card_hint==='1'&&raw.card_checked!=='yes')return {ok:false,error:'カード決済の候補があるため、支払方法を原本・支払明細と照合してください'};
 const receipt_date=clean(raw.receipt_date,10),payee=clean(raw.payee,100);
 let purpose=clean(raw.purpose,200);
 let category=CATEGORIES.find(c=>c===raw.category);
 const payment_kind=raw.payment_kind;
 if(raw.claim_type==='travel'){
  const mode=clean(raw.travel_kind,20),from=clean(raw.travel_from,40),to=clean(raw.travel_to,40),detail=clean(raw.travel_detail,70);
  const isRoute=['鉄道','新幹線','飛行機','バス','タクシー'].includes(mode);
  if(!TRAVEL_KINDS.includes(mode))return {ok:false,error:'交通手段・宿泊などの区分を選んでください'};
  if(!purpose)return {ok:false,error:'出張・移動の目的を入力してください'};
  if(isRoute){
   const direction=raw.travel_direction;
   if(!from||!to||!['片道','往復'].includes(String(direction)))return {ok:false,error:'出発地・到着地・片道／往復を入力してください'};
   purpose=`【旅費：${mode}】${from} → ${to}（${direction}）／目的：${clean(purpose,65)}`;
  }else{
   if(!detail)return {ok:false,error:'宿泊先・利用場所などの明細を入力してください'};
   purpose=`【旅費：${mode}】${detail}／目的：${clean(purpose,100)}`;
  }
  category='旅費交通費';
 }else if(raw.claim_type!==undefined&&raw.claim_type!=='expense')return {ok:false,error:'申請区分を確認してください'};
 const amount=Number(typeof raw.amount==='string'?raw.amount.replace(/[,，円¥\s]/g,''):raw.amount);
 if(!isDay(receipt_date)||receipt_date>today||new Date(receipt_date+'T00:00:00Z').toISOString().slice(0,10)!==receipt_date)return {ok:false,error:'領収書の日付を正しく入力してください'};
 if(!payee||!purpose||!category)return {ok:false,error:'支払先・科目・利用目的を入力してください'};
 if(!Number.isInteger(amount)||amount<=0||amount>99999999)return {ok:false,error:'金額を1円以上の整数で入力してください'};
 if(payment_kind!=='personal'&&payment_kind!=='company')return {ok:false,error:'支払方法を選んでください'};
 const payment_method=raw.payment_method===undefined?null:raw.payment_method;
 if(payment_method!==null&&!(payment_kind==='personal'?['cash','personal_card','personal_other']:['company_card','company_other']).includes(String(payment_method)))return {ok:false,error:'支払区分と実際の決済手段を確認してください'};
 return {ok:true,value:{receipt_date,payee,payee_key:payeeKey(payee),category,purpose,amount,payment_kind,card_payment_hint:raw.card_hint==='1',payment_method:payment_method as PaymentMethod|null}};
}
export function allowedPayMonth(month:string,today:string,payDay:number){
 if(!isYm(month))return false;
 const cur=today.slice(0,7),[y,m]=cur.split('-').map(Number),prev=new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7);
 return month===cur || (month===prev&&Number(today.slice(8,10))<=payDay);
}
/** Admin own-receipt form only: the still-open previous month's receipt may be settled in that month.
 * Receipt date is never a submission date. General staff always retain the actual submission month. */
export function adminReceiptPayMonth(receiptDate:string,today:string,payDay:number):string {
 const current=today.slice(0,7),month=receiptDate.slice(0,7);
 return isDay(receiptDate)&&receiptDate<=today&&month!==current&&Number.isInteger(payDay)&&payDay>=1&&payDay<=28&&allowedPayMonth(month,today,payDay)?month:current;
}
export function claimSummary(rows:Claim[]){
 const map=new Map<number,{staff_id:number;name:string;reimbursement:number;settled:number;company:number;count:number}>();
 for(const r of rows.filter(r=>r.status==='approved')){
  const x=map.get(r.staff_id)??{staff_id:r.staff_id,name:r.staff_name,reimbursement:0,settled:0,company:0,count:0};
  if(r.payment_kind==='personal'){if(r.settled_at)x.settled+=r.amount;else x.reimbursement+=r.amount;}else if(r.payment_kind==='company')x.company+=r.amount;
  x.count++;map.set(r.staff_id,x);
 }
 const people=[...map.values()].sort((a,b)=>a.staff_id-b.staff_id);
 return {people,reimbursement:people.reduce((s,p)=>s+p.reimbursement,0),company:people.reduce((s,p)=>s+p.company,0),settled:people.reduce((s,p)=>s+p.settled,0)};
}
