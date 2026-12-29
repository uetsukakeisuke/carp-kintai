import { NextRequest, NextResponse } from 'next/server';
import { currentUser,isManager } from '@/lib/auth';
import { sql } from '@/lib/db';
import { readParts } from '@/lib/data';
import { jstParts,hm } from '../../../../lib/time';
import { calendarMonth,makeCalendarModel,type CalendarShift,type CalendarTask } from '../../../../lib/shift-calendar-pdf-model';
import { renderShiftCalendarPDF,CalendarOverflowError } from '../../../../lib/shift-calendar-pdf';
import type { Slot } from '@/lib/slot-rules';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const headers={'Cache-Control':'private, no-store'};
export async function GET(req:NextRequest){
 const user=await currentUser();
 if(!user||!isManager(user))return NextResponse.json({error:'管理者ログインが必要です'},{status:403,headers});
 const storeId=Number(req.nextUrl.searchParams.get('store')),ym=req.nextUrl.searchParams.get('ym')??'',m=calendarMonth(ym);
 if(!Number.isSafeInteger(storeId)||storeId<1||!m)return NextResponse.json({error:'店舗・年月が正しくありません'},{status:400,headers});
 try{
  const snapshot=await sql.begin(async tx=>{
   await tx`set transaction isolation level repeatable read read only`;
   const [store]=await tx<{name:string}[]>`select name from stores where id=${storeId} and active`;
   if(!store)return {error:'店舗が見つかりません',status:404} as const;
   const [period]=await tx<{status:string}[]>`select status from shift_periods where store_id=${storeId} and year=${m.year} and month=${m.month}`;
   if(!period||!['published','changed'].includes(period.status))return {error:'この月はまだ公開されていません。下書きは出力しません。',status:409} as const;
   const raw=await tx<(Omit<CalendarShift,'parts'>&{parts:unknown})[]>`select p.staff_id,s.name,p.work_date,p.start_min,p.end_min,to_jsonb(p)->'parts' as parts from published_shifts p join staff s on s.id=p.staff_id where p.store_id=${storeId} and p.work_date between ${m.from} and ${m.to} order by p.work_date,p.staff_id`;
   const slots=await tx<Slot[]>`select id,work_date,start_min,end_min,capacity,label from shift_slots where store_id=${storeId} and work_date between ${m.from} and ${m.to} order by work_date,start_min,id`;
   const tasks=await tx<CalendarTask[]>`select work_date,title,at_min from day_tasks where store_id=${storeId} and work_date between ${m.from} and ${m.to} and staff_id is null and kind='task' order by work_date,at_min nulls last,id`;
   const shifts=raw.map(r=>{const parts=readParts(r.parts);if(r.parts!=null&&r.parts!==''&&r.parts!=='null'&&!(Array.isArray(r.parts)&&r.parts.length===0)&&!parts)throw new Error('invalid published shift parts');return {...r,parts};});
   return {store:store.name,changed:period.status==='changed',shifts,slots,tasks};
  });
  if('error' in snapshot)return NextResponse.json({error:snapshot.error},{status:snapshot.status,headers});
  const t=jstParts();
  const model=makeCalendarModel({ym,...snapshot,asOf:t.date+' '+hm(t.minute)});
  const bytes=await renderShiftCalendarPDF(model);
  return new Response(new Uint8Array(bytes),{headers:{...headers,'Content-Type':'application/pdf','Content-Disposition':"attachment; filename=shift-"+ym+".pdf; filename*=UTF-8''"+encodeURIComponent(ym+'_'+snapshot.store+'_確定シフト.pdf'),'X-Content-Type-Options':'nosniff'}});
 }catch(e){
  if(e instanceof CalendarOverflowError)return NextResponse.json({error:e.message},{status:422,headers});
  return NextResponse.json({error:'シフトPDFを作成できませんでした。時間をおいて再試行してください。'},{status:503,headers});
 }
}
