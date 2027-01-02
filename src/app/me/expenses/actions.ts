'use server';
import { requireAdmin, requireUser } from '@/lib/auth';
import { submitClaim } from '@/lib/staff-expenses-data';
import { revalidatePath } from 'next/cache';
export async function submitReceiptAction(fd:FormData){
 const u=await requireUser();
 const f=fd.get('receipt');
 if(!(f instanceof File))return {ok:false,error:'領収書を添付してください'};
 const r=await submitClaim(u.id,Object.fromEntries(fd),f);
 if(r.ok){revalidatePath('/me/expenses');revalidatePath('/manage/my-expenses');revalidatePath('/manage/staff-expenses')}
 return r;
}

/** Separate server-side permission gate; the normal staff action ignores any claimed target month. */
export async function submitAdminReceiptAction(fd:FormData){
 const u=await requireAdmin();
 const f=fd.get('receipt');
 if(!(f instanceof File))return {ok:false,error:'領収書を添付してください'};
 const r=await submitClaim(u.id,Object.fromEntries(fd),f,true);
 if(r.ok){revalidatePath('/me/expenses');revalidatePath('/manage/my-expenses');revalidatePath('/manage/staff-expenses')}
 return r;
}
