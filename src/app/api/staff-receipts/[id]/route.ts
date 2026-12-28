import { currentUser } from '@/lib/auth';
import { slipUnlocked } from '@/lib/payslips';
import { receiptFile } from '@/lib/staff-expenses-data';
export const dynamic='force-dynamic';
export async function GET(_req:Request,{params}:{params:Promise<{id:string}>}){
 const u=await currentUser();
 if(!u)return new Response('ログインしてください',{status:401,headers:{'Cache-Control':'no-store'}});
 if(u.role!=='admin'&&!await slipUnlocked(u.id))return new Response('暗証番号を入力してください',{status:403,headers:{'Cache-Control':'no-store'}});
 const id=Number((await params).id);
 if(!Number.isSafeInteger(id)||id<=0)return new Response('見つかりません',{status:404});
 const f=await receiptFile(u.id,u.role==='admin',id);
 if(!f)return new Response('見つかりません',{status:404,headers:{'Cache-Control':'no-store'}});
 return new Response(new Uint8Array(f.image_data),{headers:{'Content-Type':f.image_mime,'Content-Disposition':'inline; filename="'+f.image_name+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; img-src 'self' data:; sandbox"}});
}
