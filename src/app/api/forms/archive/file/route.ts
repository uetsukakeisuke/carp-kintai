import { NextResponse } from 'next/server';
import { archiveAuthorized, archiveFile } from '../../../../../lib/drive-archive';
export const dynamic='force-dynamic';
export const maxDuration=30;
export async function GET(req:Request){
 if(!archiveAuthorized(req.headers.get('x-archive-secret')))return new NextResponse('Not available',{status:404});
 const p=new URL(req.url).searchParams;
 try{
  const r=await archiveFile(p.get('kind')??'',Number(p.get('id')),p.get('sha')??'');
  if(!r)return new NextResponse('Not found',{status:404});
  return new NextResponse(Buffer.from(r.bytes),{headers:{'content-type':r.mime,'cache-control':'private, no-store','x-content-type-options':'nosniff'}});
 }catch{return new NextResponse('Not available',{status:503});}
}
