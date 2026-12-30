'use server';
import { requireUser } from '@/lib/auth';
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
