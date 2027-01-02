'use server';
import { requireAdmin } from '@/lib/auth';
import { decideClaim, markClaimSettled, revokeClaimApproval } from '@/lib/staff-expenses-data';
import { revalidatePath } from 'next/cache';
export async function decideReceiptAction(id:number,decision:'approved'|'rejected',month:string,reason:string,reviewed:boolean,existingPaymentReportChecked=false,priorApprovalChecked=false,priorApprovalMemo=''){
 const u=await requireAdmin();
 if(!Number.isSafeInteger(id)||id<=0||!['approved','rejected'].includes(decision))return {ok:false,error:'不正な操作です'};
 if(decision==='approved'&&reviewed!==true)return {ok:false,error:'領収書と支払方法を確認してください'};
 const r=await decideClaim(u.id,id,decision,month,String(reason),existingPaymentReportChecked===true,priorApprovalChecked===true,String(priorApprovalMemo));
 if(r.ok){revalidatePath('/manage/staff-expenses');revalidatePath('/manage/report');revalidatePath('/me/expenses');revalidatePath('/manage/my-expenses')}
 return r;
}

export async function markReceiptSettledAction(id:number,ref:string,checked:boolean){
 const u=await requireAdmin();if(!Number.isSafeInteger(id)||id<=0||checked!==true)return {ok:false,error:'実際の振込を確認してください'};
 const r=await markClaimSettled(u.id,id,String(ref));
 if(r.ok){revalidatePath('/manage/staff-expenses');revalidatePath('/manage/report');revalidatePath('/me/expenses');revalidatePath('/manage/my-expenses')}return r;
}

export async function revokeReceiptApprovalAction(id:number,reason:string,checked:boolean){
 const u=await requireAdmin();if(!Number.isSafeInteger(id)||id<=0||checked!==true)return {ok:false,error:'未払いであることを確認してください'};
 const r=await revokeClaimApproval(u.id,id,String(reason));
 if(r.ok){revalidatePath('/manage/staff-expenses');revalidatePath('/manage/report');revalidatePath('/me/expenses');revalidatePath('/manage/my-expenses')}return r;
}
