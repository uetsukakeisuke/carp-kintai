'use server';
import { revalidatePath } from 'next/cache';
import { requireUser, requireManager } from '@/lib/auth';
import { submitDayReport, reviewDayReport } from '@/lib/workday-report';

const valid = (date: string,snapshot: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && /^[a-f0-9]{64}$/.test(snapshot);
export async function submitWorkdayReport(date: string,snapshot: string,reason: string,workDetails:string) {
  const u = await requireUser();
  if (!valid(date,snapshot) || typeof reason !== 'string' || reason.trim().length < 1 || reason.trim().length > 1000 || typeof workDetails!=='string' || !workDetails.trim() || workDetails.trim().length>1000) return {ok:false as const,error:'実際の勤務が8時間を超えた理由と作業内容を入力してください。'};
  const error = await submitDayReport(u.id,date,snapshot,reason.trim(),workDetails.trim());
  if (error) return {ok:false as const,error};
  revalidatePath('/me/calendar'); revalidatePath('/manage/attendance'); revalidatePath('/manage/report');
  return {ok:true as const,message:'超過勤務報告書を提出しました。'};
}
export async function reviewWorkdayReport(staffId: number,date: string,snapshot: string,note: string) {
  const u = await requireManager();
  if (!Number.isInteger(staffId) || staffId <= 0 || !valid(date,snapshot) || typeof note !== 'string' || note.trim().length < 1 || note.trim().length > 1000) return {ok:false as const,error:'実際の勤務・休憩を確認した内容を入力してください。'};
  const error = await reviewDayReport(u.id,staffId,date,snapshot,note.trim());
  if (error) return {ok:false as const,error};
  revalidatePath('/me/calendar'); revalidatePath('/manage/attendance'); revalidatePath('/manage/report');
  return {ok:true as const,message:'勤務報告書を確認しました。'};
}
