'use server';
import { requireAdmin,verifyPin } from '@/lib/auth';
import { issueEmployeeKey,revokeEmployeeKey,isProvider } from '@/lib/employee-ai-api';
import { revalidatePath } from 'next/cache';
export async function issueEmployeeAction(staffId:number,provider:string,pin:string,confirmed:boolean){
 const u=await requireAdmin();
 if(!confirmed||!isProvider(provider))return {ok:false as const,error:'本人・サービス・安全設定の確認が必要です'};
 const valid=await verifyPin(u.id,pin);
 if(!valid.ok)return {ok:false as const,error:valid.error};
 if(valid.mustChange)return {ok:false as const,error:'管理者PINを変更してから発行してください'};
 try{
  const key=await issueEmployeeKey(u.id,Number(staffId),provider);
  if(!key)return {ok:false as const,error:'対象社員または接続先の安全確認が未設定です'};
  revalidatePath('/manage/api');
  return {ok:true as const,key};
 }catch{return {ok:false as const,error:'発行できませんでした。管理者に確認してください'};}
}
export async function revokeEmployeeAction(id:string){
 await requireAdmin();
 try{
  if(!await revokeEmployeeKey(id))return {ok:false as const,error:'失効済みまたは無効なキーです'};
  revalidatePath('/manage/api');return {ok:true as const,message:'失効しました'};
 }catch{return {ok:false as const,error:'失効処理を確認してください'};}
}
