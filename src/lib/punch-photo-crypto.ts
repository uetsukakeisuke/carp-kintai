import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { PHOTO_MAX_BYTES, PHOTO_NOTICE, type PunchPhotoInput } from './punch-photo';
export function decodeKey(s: string | undefined): Buffer | null {
  if(!s || !/^[A-Za-z0-9+/]{43}=$/.test(s)) return null;
  const key=Buffer.from(s,'base64'); return key.length===32 ? key:null;
}
function boundedJpeg(b:Buffer) {
  // A valid SOF segment must describe a small JPEG; reject arbitrary files with JPEG prefix/suffix.
  let i=2;
  while(i<b.length-4){
    if(b[i++]!==0xff)return false;
    while(b[i]===0xff)i++;
    const marker=b[i++];if(marker===0xda||marker===0xd9)return false;
    if(i+2>b.length)return false;const length=b.readUInt16BE(i);if(length<2||i+length>b.length)return false;
    if([0xc0,0xc1,0xc2,0xc3].includes(marker)){
      if(length<8)return false;const h=b.readUInt16BE(i+3),w=b.readUInt16BE(i+5);return h>0&&w>0&&h<=320&&w<=320;
    }
    i+=length;
  }
  return false;
}
export function validatePhoto(input: unknown): { data: Buffer; source: PunchPhotoInput['source'] } | null {
  if(!input || typeof input!=='object') return null;
  const p=input as Partial<PunchPhotoInput>;
  if(p.notice!==PHOTO_NOTICE || (p.source!=='camera' && p.source!=='file') || typeof p.jpeg!=='string')return null;
  const m=/^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(p.jpeg);
  if(!m || m[1].length>Math.ceil(PHOTO_MAX_BYTES/3)*4 || m[1].length%4!==0)return null;
  const data=Buffer.from(m[1],'base64');
  if(data.toString('base64')!==m[1]||data.length<4||data.length>PHOTO_MAX_BYTES||data[0]!==0xff||data[1]!==0xd8||data.at(-2)!==0xff||data.at(-1)!==0xd9||!boundedJpeg(data))return null;
  return {data,source:p.source};
}
function aad(id:number|string,source:string){return Buffer.from(`carp-punch-photo/v1/${id}/${source}`);}
export function sealPhoto(key:Buffer,id:number|string,source:string,jpeg:Buffer){const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(aad(id,source));return Buffer.concat([nonce,c.update(jpeg),c.final(),c.getAuthTag()]);}
export function openPhoto(key:Buffer,id:number|string,source:string,data:Buffer){if(data.length<32)throw Error('invalid photo');const d=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));d.setAAD(aad(id,source));d.setAuthTag(data.subarray(data.length-16));return Buffer.concat([d.update(data.subarray(12,data.length-16)),d.final()]);}
