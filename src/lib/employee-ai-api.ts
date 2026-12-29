import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import type postgres from 'postgres';
import { sql } from './db';
import { addDays, jstParts } from './time';
import { summarizeDay, type PunchKind } from './calc';
import { isProvisionalOut } from './work-rules';
import { cleanParts } from './shift-parts';

export const PROVIDERS = {company_claude:'社用Claude',private_muse:'私用Muse'} as const;
export type Provider = keyof typeof PROVIDERS;
export const enabled = () => process.env.EMPLOYEE_AI_API_ENABLED === '1';
export const staffAllowed = (id:number) => (process.env.EMPLOYEE_AI_API_ALLOWED_STAFF_IDS??'').split(',').some(x=>/^\d+$/.test(x.trim())&&Number(x.trim())===id);
export const providerReady = (provider:Provider) => provider==='company_claude' ? process.env.EMPLOYEE_AI_CLAUDE_VERIFIED==='1' : provider==='private_muse' && process.env.EMPLOYEE_AI_MUSE_VERIFIED==='1';
export const isProvider = (x:unknown): x is Provider => x === 'company_claude' || x === 'private_muse';
export const hashEmployeeKey = (key:string) => createHash('sha256').update(key).digest('hex');
const KEY_RE = /^Bearer (ckme_[A-Za-z0-9_-]{43})$/;
const dateOk = (x:string|null):x is string => !!x && /^\d{4}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10) === x;
export function employeeRange(url:URL,today=jstParts().date) {
 const p=url.searchParams;
 const allowed = new Set(['date','from','to']);
 for (const key of p.keys()) if(!allowed.has(key)||p.getAll(key).length!==1) return null;
 const d=p.get('date');
 if(d!==null && (p.has('from')||p.has('to'))) return null;
 const from=d??p.get('from')??today, to=d??p.get('to')??from;
 if(!dateOk(from)||!dateOk(to)||from<addDays(today,-365)||to>addDays(today,62)||to<from||to>addDays(from,30))return null;
 return {from,to};
}
type KeyRow = {id:string,staff_id:number,provider:Provider,expires_at:Date,revoked_at:Date|null};
type RawPunch = {work_date:string,kind:PunchKind,minute:number,via:string,original_minute:number|null};
type RawShift = {work_date:string,start_min:number,end_min:number,parts:unknown};
const clock=(min:number|null)=>min===null?null:`${String(Math.floor(min/60)).padStart(2,'0')}:${String(min%60).padStart(2,'0')}`;
function partsOf(x:unknown):[number,number][]|null{
 if(typeof x==='string')try{x=JSON.parse(x)}catch{return null;}
 const p=cleanParts(x);return p==='bad'?null:p;
}
export function serializeAttendance(punches:RawPunch[],shifts:RawShift[],from:string,to:string,now=jstParts()){
 const days=[];
 for(let date=from;date<=to;date=addDays(date,1)){
  const pp=punches.filter(p=>p.work_date===date),sh=shifts.filter(p=>p.work_date===date);
  const oldOpen=date===addDays(now.date,-1)&&now.minute<300&&pp.length>0&&pp.at(-1)?.kind!=='out';
  const current=date===now.date||oldOpen;
  const s=summarizeDay(pp,{date,now:current?now.minute+(oldOpen?1440:0):null,isPast:date<now.date&&!oldOpen});
  days.push({date,shift:sh.map(x=>({start:clock(x.start_min),end:clock(x.end_min),parts:partsOf(x.parts)?.map(([a,b])=>({start:clock(a),end:clock(b)}))??null})),
   attendance:{first_in:clock(s.firstIn),last_out:clock(s.lastOut),work_minutes:s.workMin,break_minutes:s.breakMin,break_automatic:s.breakAuto,complete:s.complete&&!pp.some(isProvisionalOut),
   provisional_out:pp.some(isProvisionalOut),state:s.state,segments:s.segments.map(seg=>({start:clock(seg.start),end:clock(seg.end),ongoing:seg.live}))}});
 }
 return {from,to,timezone:'Asia/Tokyo',note:'実働の集計。仮退勤・未確定・自動休憩を含む場合があり、給与確定値ではない。24:00以降は翌日。',days};
}
type Tx = postgres.TransactionSql;
export async function issueEmployeeKey(actorId:number,staffId:number,provider:Provider){
 if(!enabled()||!Number.isSafeInteger(staffId)||staffId<1||!isProvider(provider)||!staffAllowed(staffId)||!providerReady(provider))return null;
 const key='ckme_'+randomBytes(32).toString('base64url');
 return sql.begin(async tx=>{
  await tx`select pg_advisory_xact_lock(7105,${staffId})`;
  const [staff]=await tx`select id from staff where id=${staffId} and active`;
  if(!staff)return null;
  // Rotate the previous key for this exact employee/provider only.
  await tx`update employee_ai_api_keys set revoked_at=now() where staff_id=${staffId} and provider=${provider} and revoked_at is null`;
  await tx`insert into employee_ai_api_keys(staff_id,provider,key_hash,prefix,created_by,expires_at)
   values(${staffId},${provider},${hashEmployeeKey(key)},${key.slice(0,12)},${actorId},now()+interval '14 days')`;
  return key;
 });
}
export async function revokeEmployeeKey(id:string){
 if(!/^\d{1,18}$/.test(id))return false;
 const r=await sql`update employee_ai_api_keys set revoked_at=now() where id=${id}::bigint and revoked_at is null returning id`;
 return r.length===1;
}
export type EmployeeKeyList = {id:string,staff_id:number,staff_name:string,provider:Provider,prefix:string,created_at:Date,expires_at:Date,revoked_at:Date|null,last_used_at:Date|null,read_count:number};
export async function employeeKeys(){
 return sql<EmployeeKeyList[]>`select k.id::text,k.staff_id,s.name as staff_name,k.provider,k.prefix,k.created_at,k.expires_at,k.revoked_at,k.last_used_at,
   (select count(*)::int from employee_ai_api_access a where a.key_id=k.id) as read_count
   from employee_ai_api_keys k join staff s on s.id=k.staff_id order by k.created_at desc limit 100`;
}
const headers={'cache-control':'private, no-store, max-age=0','pragma':'no-cache','x-content-type-options':'nosniff','vary':'Authorization'};
const json=(body:unknown,status=200)=>Response.json(body,{status,headers});
export async function employeeRead(req:Request){
 if(!enabled())return json({error:'Not available'},404);
 if(req.method!=='GET')return json({error:'Method not allowed'},405);
 const m=KEY_RE.exec(req.headers.get('authorization')??'');
 if(!m)return json({error:'Unauthorized'},401);
 const range=employeeRange(new URL(req.url));
 if(!range)return json({error:'Invalid date range (31 days per request, last 365 days to next 62 days)'},400);
 try{
  return await sql.begin(async(tx:Tx)=>{
   // The employee identity comes exclusively from a valid, unexpired key; never from request data.
   const [k]=await tx<KeyRow[]>`select k.id::text,k.staff_id,k.provider,k.expires_at,k.revoked_at
      from employee_ai_api_keys k join staff s on s.id=k.staff_id
      where k.key_hash=${hashEmployeeKey(m[1])} and k.revoked_at is null and k.expires_at>now() and s.active
      for update of k`;
   if(!k||!staffAllowed(k.staff_id)||!providerReady(k.provider))return json({error:'Unauthorized'},401);
   const [count]=await tx<{window_count:number}[]>`update employee_ai_api_keys set
    window_count=case when window_start <=now()-interval '1 hour' then 1 else window_count+1 end,
    window_start=case when window_start <=now()-interval '1 hour' then now() else window_start end
    where id=${k.id}::bigint and (window_start <=now()-interval '1 hour' or window_count<60) returning window_count`;
   if(!count)return json({error:'Too many requests'},429);
   const ps=await tx<RawPunch[]>`select work_date::text,kind,minute,via,original_minute from punches
    where staff_id=${k.staff_id} and not voided and work_date between ${range.from} and ${range.to} order by work_date,minute,id`;
   const ss=await tx<RawShift[]>`select work_date::text,start_min,end_min,to_jsonb(p)->'parts' as parts
    from published_shifts p where staff_id=${k.staff_id} and work_date between ${range.from} and ${range.to} order by work_date,start_min`;
   await tx`insert into employee_ai_api_access(key_id,from_date,to_date) values(${k.id}::bigint,${range.from},${range.to})`;
   await tx`update employee_ai_api_keys set last_used_at=now() where id=${k.id}::bigint`;
   return json(serializeAttendance(ps,ss,range.from,range.to));
  });
 } catch {return json({error:'Temporarily unavailable'},503);}
}
