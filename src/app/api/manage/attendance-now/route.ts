import { NextRequest, NextResponse } from 'next/server';
import { currentUser, isManager } from '@/lib/auth';
import { listStaff, punchesBetween, publishedShifts } from '@/lib/data';
import { attendanceLiveBoard } from '../../../../lib/attendance-live-status';
import { addDays, jstParts } from '../../../../lib/time';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};
export async function GET(req:NextRequest) {
  const u=await currentUser();
  if(!u||!isManager(u)) return NextResponse.json({error:'管理者ログインが必要です'},{status:403,headers});
  const storeId=Number(req.nextUrl.searchParams.get('store'));
  if(!Number.isSafeInteger(storeId)||storeId<1) return NextResponse.json({error:'店舗の指定が必要です'},{status:400,headers});
  const now=jstParts(), prev=addDays(now.date,-1);
  const [staff,events,plans]=await Promise.all([listStaff(),punchesBetween(prev,now.date),publishedShifts(prev,now.date)]);
  return NextResponse.json(attendanceLiveBoard(staff,events,plans,now,storeId),{headers});
}
