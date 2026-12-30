import { NextResponse } from 'next/server';
import { archiveAck, archiveAuthorized, archiveManifest } from '../../../../lib/drive-archive';
export const dynamic='force-dynamic';
export const maxDuration=30;
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers:{'cache-control':'no-store'}});
export async function GET(req:Request){
 if(!archiveAuthorized(req.headers.get('x-archive-secret')))return json({ok:false,error:'Not available'},404);
 try{return json({ok:true,...await archiveManifest()});}catch{return json({ok:false,error:'保管準備の確認が必要です'},503);}
}
export async function POST(req:Request){
 if(!archiveAuthorized(req.headers.get('x-archive-secret')))return json({ok:false,error:'Not available'},404);
 try{return await archiveAck(await req.json())?json({ok:true}):json({ok:false,error:'記録の再確認が必要です'},409);}
 catch{return json({ok:false,error:'記録の再確認が必要です'},503);}
}
