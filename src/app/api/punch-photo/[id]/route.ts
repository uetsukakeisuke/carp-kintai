import { currentUser } from '@/lib/auth';
import { readPunchPhoto } from '@/lib/punch-photo-data';
export const dynamic='force-dynamic';
const HEADERS={'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",'Referrer-Policy':'no-referrer'};
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){
 const u=await currentUser();if(!u)return new Response('ログインしてください',{status:401,headers:HEADERS});
 if(u.role!=='admin')return new Response('閲覧権限がありません',{status:403,headers:HEADERS});
 const id=Number((await params).id);if(!Number.isSafeInteger(id)||id<=0)return new Response('写真は見つかりません',{status:404,headers:HEADERS});
 try{const data=await readPunchPhoto(u.id,id);if(!data)return new Response('写真なし・保存期限切れ',{status:404,headers:HEADERS});return new Response(new Uint8Array(data),{headers:{...HEADERS,'Content-Type':'image/jpeg','Content-Disposition':'inline; filename="punch-photo.jpg"'}});}catch{return new Response('写真を確認できません',{status:503,headers:HEADERS});}
}
