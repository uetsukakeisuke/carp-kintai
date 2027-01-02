import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import { sql } from './db';
import { formNames } from './expenses';
import { jstParts } from './time';
import { ARCHIVE_START, lastClosedMonth, personFolder, receiptCategory, receiptExt, validHash, validYm } from './drive-archive-rules';

export function archiveDestination(){
 const rootId=process.env.DRIVE_ARCHIVE_ROOT_ID?.trim()??"",owner=process.env.DRIVE_ARCHIVE_OWNER?.trim()??"";
 return /^[A-Za-z0-9_-]{10,160}$/.test(rootId)&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(owner)?{rootId,owner}:null;
}

// Independent secret, only company administrator and the existing company GAS project.
// No receipt access using the existing payroll-only import secret.
export function archiveSecret():string|null{
 const key=process.env.DRIVE_ARCHIVE_SECRET;
 return process.env.DRIVE_ARCHIVE_ENABLED==='1'&&archiveDestination()&&key&&key.length>=32?key:null;
}
export function archiveAuthorized(given:string|null){
 const key=archiveSecret();
 if(!key||!given)return false;
 const a=Buffer.from(key),b=Buffer.from(given);
 return a.length===b.length&&timingSafeEqual(a,b);
}
export async function queueReportExport(ym:string,folder:string,bytes:Uint8Array){
 if(!archiveSecret())return false;
 if(!validYm(ym)||ym<ARCHIVE_START)return false;
 if(!/^\d{6}(支給分|dot)$/i.test(folder))throw new Error('給与支給月のフォルダが不明です');
 const sha=createHash('sha256').update(bytes).digest('hex');
 await sql`insert into expense_drive_exports(ym,folder,sha256,bytes)
 values(${ym},${folder},${sha},${Buffer.from(bytes)}) on conflict(ym,sha256) do nothing`;
 return true;
}
type ReceiptRow={id:number;staff_id:number;staff_name:string;duplicate_name:boolean;ym:string;image_mime:string;image_hash:string;status:string;payment_kind:string;payment_method:string|null;fingerprint:string;drive_file_id:string|null};
type ExportRow={id:number;ym:string;folder:string;sha256:string};
const idOk=(id:unknown)=>typeof id==='number'&&Number.isSafeInteger(id)&&id>0;
const fileIdOk=(id:unknown)=>typeof id==='string'&&/^[A-Za-z0-9_-]{10,160}$/.test(id);

async function receiptRows(id?:number){
 const cur=jstParts().date.slice(0,7);
 // The admin date-based exception is fixed on submission; otherwise preserve immutable submission / legacy JST acceptance.
 return sql<ReceiptRow[]>`
 with source as (
  select c.id::int, c.staff_id, s.name as staff_name,
   exists(select 1 from staff n where n.id<>s.id and n.name=s.name) as duplicate_name,
   coalesce(c.admin_pay_month,c.submission_month,to_char(c.created_at at time zone 'Asia/Tokyo','YYYY-MM')) as ym,
   c.image_mime,c.image_hash,c.status,c.payment_kind,c.payment_method,
   concat_ws('|',c.image_hash,c.staff_id::text,c.status,c.payment_kind,coalesce(c.payment_method,'')) as fingerprint,
   a.drive_file_id,a.fingerprint as saved
  from staff_expense_claims c join staff s on s.id=c.staff_id
  left join expense_drive_receipts a on a.claim_id=c.id
  where (${id??null}::int is null or c.id=${id??null}::int)
 ) select * from source
 where ym>=${ARCHIVE_START} and ym<${cur} and (${id??null}::int is not null or saved is distinct from fingerprint)
 order by id limit 30`;
}
export async function archiveManifest(){
 const today=jstParts().date;
 const [s]=await sql<{pay_day:number}[]>`select pay_day from settings where id=1`;
 if(!s||!Number.isInteger(s.pay_day)||s.pay_day<1||s.pay_day>28)throw new Error('支給日を確認してください');
 const form=(ym:string)=>({ym,...formNames(ym,s.pay_day)});
 const closed=lastClosedMonth(today);
 const rows=await receiptRows();
 const exports=await sql<ExportRow[]>`select id::int,ym,folder,sha256 from expense_drive_exports where archived_at is null order by id limit 30`;
 return {
  closed:closed>=ARCHIVE_START?[form(closed)]:[],
  receipts:rows.map(r=>{
   const ext=receiptExt(r.image_mime);
   if(!ext||!validHash(r.image_hash))throw new Error('領収証画像形式を確認してください');
   return {...form(r.ym),id:r.id,staffId:r.staff_id,person:personFolder(r.staff_name,r.staff_id,r.duplicate_name),category:receiptCategory(r.status,r.payment_kind,r.payment_method),
      mime:r.image_mime,sha:r.image_hash,filename:`receipt-${r.id}-${r.image_hash.slice(0,12)}.${ext}`,fingerprint:r.fingerprint,previousFileId:r.drive_file_id};
  }),
  exports:exports.map(r=>({...form(r.ym),folder:r.folder,id:r.id,sha:r.sha256,
   filename:`${formNames(r.ym,s.pay_day).yymm}給与報告フォーム-DOT出力-${r.sha256.slice(0,16)}.xlsx`}))
 };
}
export async function archiveFile(kind:string,id:number,hash:string){
 if(!idOk(id)||!validHash(hash))return null;
 if(kind==='excel'){
  const [r]=await sql<{bytes:Buffer}[]>`select bytes from expense_drive_exports where id=${id} and sha256=${hash} and archived_at is null`;
  return r?.bytes?{bytes:r.bytes,mime:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}:null;
 }
 if(kind!=='receipt')return null;
 const [row]=await receiptRows(id);
 if(!row||row.image_hash!==hash)return null;
 const [r]=await sql<{image_data:Buffer;image_mime:string}[]>`select image_data,image_mime from staff_expense_claims where id=${id} and image_hash=${hash}`;
 return r&&receiptExt(r.image_mime)?{bytes:r.image_data,mime:r.image_mime}:null;
}
export async function archiveAck(raw:unknown){
 if(!raw||typeof raw!=='object')return false;
 const v=raw as Record<string,unknown>;
 if(!idOk(v.id)||!fileIdOk(v.fileId)||typeof v.sha!=='string'||!validHash(v.sha))return false;
 const id=v.id as number,fileId=v.fileId as string;
 if(v.kind==='excel'){
  const [r]=await sql<{id:number}[]>`update expense_drive_exports set archived_at=now(),drive_file_id=${fileId},bytes=null
    where id=${id} and sha256=${v.sha} and archived_at is null returning id::int`;
  if(r)return true;
  const [old]=await sql<{drive_file_id:string}[]>`select drive_file_id from expense_drive_exports where id=${id} and sha256=${v.sha}`;
  return old?.drive_file_id===fileId;
 }
 if(v.kind!=='receipt'||typeof v.fingerprint!=='string')return false;
 const [row]=await receiptRows(id);
 if(!row||row.image_hash!==v.sha||row.fingerprint!==v.fingerprint)return false;
 // Ack does not alter approval or payroll state. Avoid changing the bound Drive file ID.
 const [r]=await sql<{claim_id:number}[]>`insert into expense_drive_receipts(claim_id,fingerprint,drive_file_id)
 values(${id},${row.fingerprint},${fileId})
 on conflict(claim_id) do update set fingerprint=excluded.fingerprint,archived_at=now()
 where expense_drive_receipts.drive_file_id=excluded.drive_file_id returning claim_id::int`;
 return !!r;
}

export async function archiveOverview(ym:string){
 if(!archiveSecret())return {enabled:false,pending:0,archived:0};
 try{
  const [r]=await sql<{pending:number;archived:number}[]>`select
  count(*) filter(where archived_at is null)::int as pending,
  count(*) filter(where archived_at is not null)::int as archived
  from expense_drive_exports where ym=${ym}`;
  return {enabled:true,pending:r.pending,archived:r.archived};
 }catch{return {enabled:false,pending:0,archived:0};}
}
