import 'server-only';
import { createHash } from 'node:crypto';
import { sql } from './db';
import { jstParts } from './time';
import { sniff } from './task-files';
import { adminReceiptPayMonth, allowedPayMonth, cleanClaim, payeeKey, type Claim } from './staff-expenses';
export async function claimsReady(){const [r]=await sql<{ok:boolean}[]>`select to_regclass('staff_expense_claims') is not null as ok`;return !!r?.ok;}
export async function ownClaims(staffId:number):Promise<Claim[]>{
 if(!await claimsReady())return [];
 return sql<Claim[]>`select c.id::int, c.staff_id, s.name as staff_name,c.receipt_date,c.payee,c.category,c.purpose,c.amount,c.payment_kind,c.status,c.pay_month,c.reject_reason,c.created_at,c.settled_at,c.submission_month,c.admin_pay_month,c.card_payment_hint,c.payment_method from staff_expense_claims c join staff s on s.id=c.staff_id where c.staff_id=${staffId} order by c.created_at desc limit 100`;
}
export async function adminClaims(month:string):Promise<Claim[]>{
 if(!await claimsReady())return [];
 return sql<Claim[]>`select c.id::int,c.staff_id,s.name as staff_name,c.receipt_date,c.payee,c.category,c.purpose,c.amount,c.payment_kind,c.status,c.pay_month,c.reject_reason,c.created_at,c.settled_at,c.submission_month,c.admin_pay_month,c.card_payment_hint,c.payment_method,
 exists(select 1 from staff_expense_claims d where d.id<>c.id and (d.status='approved' or (d.status='pending' and d.payment_kind='company')) and d.receipt_date=c.receipt_date and d.amount=c.amount and d.payee_key=c.payee_key)
 or exists(select 1 from expense_items e where e.day=c.receipt_date and e.amount=c.amount and lower(regexp_replace(e.payee,'[[:space:]]','','g'))=c.payee_key) as duplicate
 from staff_expense_claims c join staff s on s.id=c.staff_id where (c.status='pending' and (coalesce(c.admin_pay_month,c.submission_month) is null or coalesce(c.admin_pay_month,c.submission_month)=${month})) or c.pay_month=${month} or (c.status='rejected' and coalesce(c.admin_pay_month,to_char(c.created_at at time zone 'Asia/Tokyo','YYYY-MM'))=${month}) order by c.status='pending' desc,c.created_at desc limit 500`;
}
export async function approvedClaims(month:string):Promise<Claim[]>{
 if(!await claimsReady())return [];
 return sql<Claim[]>`select c.id::int,c.staff_id,s.name as staff_name,c.receipt_date,c.payee,c.category,c.purpose,c.amount,c.payment_kind,c.status,c.pay_month,c.reject_reason,c.created_at,c.settled_at,c.submission_month,c.admin_pay_month,c.card_payment_hint,c.payment_method from staff_expense_claims c join staff s on s.id=c.staff_id where c.status='approved' and c.pay_month=${month} order by c.staff_id,c.receipt_date,c.id`;
}
export async function receiptFile(staffId:number,admin:boolean,id:number){
 if(!await claimsReady())return null;
 const [r]=await sql<{image_name:string;image_mime:string;image_data:Buffer}[]>`select image_name,image_mime,image_data from staff_expense_claims where id=${id} and (${admin} or staff_id=${staffId})`;return r??null;
}
export async function submitClaim(staffId:number,raw:Record<string,unknown>,file:File,adminDateMode=false){
 if(!await claimsReady())return {ok:false,error:'経費精算は準備中です。管理者へご連絡ください'};
 const v=cleanClaim(raw,jstParts().date);if(!v.ok)return v;
 if(!v.value.payment_method)return {ok:false,error:'実際の決済手段を選んでください。画面を更新して再度申請してください'};
 if(!file||file.size<=0||file.size>4000000)return {ok:false,error:'領収書画像を4MB以内で添付してください'};
 const bytes=new Uint8Array(await file.arrayBuffer()),mime=sniff(bytes);
 if(mime!=='image/jpeg'&&mime!=='image/png'&&mime!=='image/webp')return {ok:false,error:'JPEG・PNG・WebPの領収書画像にしてください'};
 const hash=createHash('sha256').update(bytes).digest('hex'),x=v.value;
 return sql.begin(async tx=>{
  let adminMonth:string|null=null,expectedPeriod:string|null=null;
  if(adminDateMode){
   const [ctx]=await tx<{role:string;active:boolean;pay_day:number;today:string}[]>`select st.role,st.active,s.pay_day,to_char(clock_timestamp() at time zone 'Asia/Tokyo','YYYY-MM-DD') as today from staff st cross join settings s where st.id=${staffId} and s.id=1`;
   if(!ctx||ctx.role!=='admin'||!ctx.active)return {ok:false,error:'管理者の本人申請のみ利用できます'};
   const target=adminReceiptPayMonth(x.receipt_date,ctx.today,ctx.pay_day);
   if(raw.expense_target_month!==target)return {ok:false,error:'精算対象月が変わりました。画面を更新して再確認してください'};
   expectedPeriod=target;
   if(target!==ctx.today.slice(0,7))adminMonth=target;
  }
  const [r]=await tx<{id:number;submission_month:string|null;admin_pay_month:string|null}[]>`insert into staff_expense_claims(staff_id,receipt_date,payee,payee_key,category,purpose,amount,payment_kind,image_name,image_mime,image_data,image_hash,card_payment_hint,payment_method,admin_pay_month)
 values(${staffId},${x.receipt_date},${x.payee},${x.payee_key},${x.category},${x.purpose},${x.amount},${x.payment_kind},${'receipt.'+(mime==='image/jpeg'?'jpg':mime==='image/png'?'png':'webp')},${mime},${Buffer.from(bytes)},${hash},${x.card_payment_hint},${x.payment_method},${adminMonth})
 on conflict (image_hash) where status<>'rejected' do nothing returning id::int,submission_month,admin_pay_month`;
  if(!r)return {ok:false,error:'同じ領収書画像は既に申請済みです。管理者に確認してください'};
  if(expectedPeriod&&(r.admin_pay_month??r.submission_month)!==expectedPeriod)throw new Error('精算対象月が変わりました。申請を取り消しました。');
  await tx`insert into audit_log(actor_id,action,detail) values(${staffId},'staff_expense_submit',${tx.json({id:r.id,payment_kind:x.payment_kind,admin_pay_month:adminMonth})})`;
  return {ok:true,id:r.id};
 });
}
export async function decideClaim(adminId:number,id:number,decision:'approved'|'rejected',month:string,reason:string,closedAdminReview=false,priorAdminApprovalChecked=false,priorAdminApprovalMemo=''){
 if(!await claimsReady())return {ok:false,error:'経費精算は準備中です'};
 const today=jstParts().date;
 return sql.begin(async tx=>{
  await tx`select pg_advisory_xact_lock(hashtext('staff_expense_approval'))`;
  const [r]=await tx<(Claim&{payee_key:string})[]>`select id::int,staff_id,receipt_date,payee,payee_key,amount,payment_kind,status,submission_month,admin_pay_month from staff_expense_claims where id=${id} for update`;
  if(!r||r.status!=='pending')return {ok:false,error:'申請は既に処理されたか、見つかりません'};
  if(decision==='approved'){
   const targetMonth=r.admin_pay_month??r.submission_month;
   if(targetMonth&&month!==targetMonth)return {ok:false,error:'精算対象月は変更できません。申請の対象月を選択してください'};
   const [s]=await tx<{pay_day:number}[]>`select pay_day from settings where id=1`;
   if(!allowedPayMonth(month,today,s?.pay_day??10))return {ok:false,error:'締済みの月は選べません。今月または未支給の先月を選んでください'};
   if(r.admin_pay_month&&(!priorAdminApprovalChecked||!priorAdminApprovalMemo.trim()))return {ok:false,error:'前月精算は実際の支払い・発行済み給与報告・経理記録に含まれていないことを確認し、照合メモを入力してください'};
   if(r.payment_kind==='personal'){
    const other=await tx`select id from staff_expense_claims where id<>${id} and (status='approved' or (status='pending' and payment_kind='company')) and receipt_date=${r.receipt_date} and amount=${r.amount} and payee_key=${r.payee_key} limit 1`;
    const old=await tx<{payee:string}[]>`select payee from expense_items where day=${r.receipt_date} and amount=${r.amount}`;
    const [staff]=await tx<{name:string}[]>`select name from staff where id=${r.staff_id}`;
    const travel=await tx<{person:string;lines:{date:string;amount:number}[]}[]>`select person,lines from travel_reports where ym=${r.receipt_date.slice(0,7)}`;
    if(other.length||old.some(a=>payeeKey(a.payee)===r.payee_key)||travel.some(t=>payeeKey(t.person??'')===payeeKey(staff?.name??'')&&(t.lines??[]).some(l=>l.date===r.receipt_date&&l.amount===r.amount)))return {ok:false,error:'同日・同額の承認済み申請、既存経費または旅費に重複候補があります。重複精算防止のため承認できません'};
   }else{
    // If a personal reimbursement is already approved for the same documented expense, don't approve as company-paid silently.
    const other=await tx`select id from staff_expense_claims where id<>${id} and status='approved' and payment_kind='personal' and receipt_date=${r.receipt_date} and amount=${r.amount} and payee_key=${r.payee_key} limit 1`;
    if(other.length)return {ok:false,error:'同じ経費が個人立替として承認済みです。管理者が確認してください'};
   }
  }else {
   if(!reason.trim())return {ok:false,error:'差戻し理由を入力してください'};
   if(r.admin_pay_month){
    const [s]=await tx<{pay_day:number}[]>`select pay_day from settings where id=1`;
    if(!allowedPayMonth(r.admin_pay_month,today,s?.pay_day??10)&&!closedAdminReview)return {ok:false,error:'締済みの申請は実際の支払い・既発行の給与報告・経理記録に含まれていないことを確認してください'};
   }
  }
  await tx`update staff_expense_claims set status=${decision},pay_month=${decision==='approved'?month:null},decided_by=${adminId},decided_at=now(),reject_reason=${decision==='rejected'?reason.trim().slice(0,300):null} where id=${id} and status='pending'`;
  await tx`insert into audit_log(actor_id,action,detail) values(${adminId},'staff_expense_decide',${tx.json({id,decision,month:decision==='approved'?month:null, ...(decision==='rejected'&&r.admin_pay_month?{admin_pay_month:r.admin_pay_month,reason:reason.trim().slice(0,300),existing_payment_report_checked:closedAdminReview}:decision==='approved'&&r.admin_pay_month?{admin_pay_month:r.admin_pay_month,prior_approval_checked:priorAdminApprovalChecked,reason:priorAdminApprovalMemo.trim().slice(0,300)}:{})})})`;
  return {ok:true};
 });
}

/** Company-paid claims received after approval also block reimbursement export. */
export async function lateClaimConflicts(claims:Claim[]){
 const ids=claims.filter(c=>c.payment_kind==='personal'&&!c.settled_at).map(c=>c.id);
 if(!ids.length)return [];
 return sql<{id:number}[]>`select c.id::int from staff_expense_claims c where c.id=any(${ids}::bigint[]) and exists(select 1 from staff_expense_claims d where d.id<>c.id and (d.status='approved' or (d.status='pending' and d.payment_kind='company')) and d.receipt_date=c.receipt_date and d.amount=c.amount and d.payee_key=c.payee_key)`;
}

/** Any company cash expense overlapping an approved staff reimbursement blocks export. */
export async function legacyConflicts(claims:Claim[]){
 const personal=claims.filter(c=>c.payment_kind==='personal'&&!c.settled_at);
 if(!personal.length)return [];
 const dates=[...new Set(personal.map(c=>c.receipt_date))];
 const rows=await sql<{day:string;amount:number;payee:string}[]>`select day,amount,payee from expense_items where day=any(${dates}::date[])`;
 const travels=await sql<{person:string;lines:{date:string;amount:number}[]}[]>`select person, lines from travel_reports where ym=any(${[...new Set(dates.map(d=>d.slice(0,7)))]}::text[])`;
 return personal.filter(c=>rows.some(e=>e.day===c.receipt_date&&e.amount===c.amount&&payeeKey(e.payee)===payeeKey(c.payee)) || travels.some(t=>payeeKey(t.person??'')===payeeKey(c.staff_name)&&(t.lines??[]).some(l=>l.date===c.receipt_date&&l.amount===c.amount)));
}

/** Explicit audit confirmation after actual payment; never called by Excel export. */
export async function markClaimSettled(adminId:number,id:number,ref:string){
 if(!await claimsReady())return {ok:false,error:'経費精算は準備中です'};
 const text=ref.trim().slice(0,200);if(!text)return {ok:false,error:'実際の支払日・照合メモを入力してください'};
 return sql.begin(async tx=>{
 const [r]=await tx<{id:number}[]>`update staff_expense_claims set settled_at=now(),settled_by=${adminId},settlement_ref=${text} where id=${id} and status='approved' and payment_kind='personal' and settled_at is null returning id::int`;
 if(!r)return {ok:false,error:'精算済み、または精算対象外の申請です'};
 await tx`insert into audit_log(actor_id,action,detail) values(${adminId},'staff_expense_settled',${tx.json({id,ref:text})})`;
 return {ok:true};
 });
}

/** Cancel only an unpaid personal approval, with a reason and audit trail. */
export async function revokeClaimApproval(adminId:number,id:number,reason:string){
 if(!await claimsReady())return {ok:false,error:'経費精算は準備中です'};
 const text=reason.trim().slice(0,300);if(!text)return {ok:false,error:'取消理由を入力してください'};
 return sql.begin(async tx=>{
  await tx`select pg_advisory_xact_lock(hashtext('staff_expense_approval'))`;
  const [r]=await tx<{id:number}[]>`update staff_expense_claims set status='rejected',pay_month=null,decided_by=${adminId},decided_at=now(),reject_reason=${text} where id=${id} and status='approved' and payment_kind='personal' and settled_at is null returning id::int`;
  if(!r)return {ok:false,error:'承認取消できません。支払確認済み、または対象外です'};
  await tx`insert into audit_log(actor_id,action,detail) values(${adminId},'staff_expense_revoke',${tx.json({id,reason:text})})`;
  return {ok:true};
 });
}
