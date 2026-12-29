import 'server-only';
import type postgres from 'postgres';
import { sql, audit } from './db';
import { decodeKey, validatePhoto, sealPhoto, openPhoto } from './punch-photo-crypto';
import { PHOTO_NOTICE, PHOTO_DAYS } from './punch-photo';
const key=()=>decodeKey(process.env.PUNCH_PHOTO_KEY);
export function punchPhotosEnabled(){return process.env.PUNCH_PHOTOS_ENABLED==='1'&&!!key();}
export async function storePunchPhoto(tx:postgres.Sql,id:number|string,input:unknown){
  const k=key();if(!punchPhotosEnabled()||!k)return false;
  const p=validatePhoto(input);if(!p)return false;
  const ciphertext=sealPhoto(k,id,p.source,p.data);
  await tx`insert into punch_photos (punch_id,encrypted_jpeg,capture_source,notice_version,expires_at) values (${id},${ciphertext},${p.source},${PHOTO_NOTICE},now()+(${PHOTO_DAYS}::int * interval '1 day'))`;
  return true;
}
export async function availablePhotoIds(ids:(number|string)[]){
  if(!key()||!ids.length)return new Map<string,string>();
  try { const rows=await sql<{punch_id:string;capture_source:string}[]>`select f.punch_id,f.capture_source from punch_photos f join punches p on p.id=f.punch_id where f.punch_id=any(${ids.map(String)}::bigint[]) and f.expires_at>now() and not p.voided`;
    return new Map(rows.map(x=>[String(x.punch_id),x.capture_source])); } catch { return new Map<string,string>(); }
}
export async function readPunchPhoto(adminId:number,id:number){
  const k=key();if(!k)return null;
  const [r]=await sql<{encrypted_jpeg:Buffer;capture_source:string}[]>`select f.encrypted_jpeg,f.capture_source from punch_photos f join punches p on p.id=f.punch_id where f.punch_id=${id} and f.expires_at>now() and not p.voided`;
  if(!r)return null;
  const data=openPhoto(k,id,r.capture_source,r.encrypted_jpeg);
  // Do not expose picture when the access audit failed.
  await audit(adminId,'punch_photo_view',{punchId:id});
  return data;
}
export async function purgeExpiredPunchPhotos(){
  const [t]=await sql<{exists:boolean}[]>`select to_regclass('public.punch_photos') is not null as exists`;
  if(t?.exists)await sql`delete from punch_photos where expires_at<=now()`;
}
