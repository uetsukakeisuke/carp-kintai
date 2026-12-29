import { autoBreakDay, canPunch, placeBreak, summarizeDay, type Punch } from './calc';
import { addDays } from './time';
export const MAX_BULK_ATTENDANCE = 100;
export type AttendanceTarget = { staffId: number; date: string };
export type AttendanceInput = { start: number; end: number; breakMode: 'none' | 'actual'; breakStart: number; breakEnd: number; reason: string; confirmed: boolean };
export function attendancePunches(date: string, input: AttendanceInput): Punch[] | null {
  const {start,end,breakMode,breakStart,breakEnd}=input;
  if (![start,end].every(Number.isInteger)||start<0||start>=1440||end<=start||end>1740) return null;
  const points: Punch[]=[{kind:'in',minute:start}];
  if(breakMode==='actual'){
    if(![breakStart,breakEnd].every(Number.isInteger)||breakStart<=start||breakEnd<=breakStart||breakEnd>=end)return null;
    points.push({kind:'break_start',minute:breakStart},{kind:'break_end',minute:breakEnd});
  }else if(breakMode==='none'){
    // 自動控除日でも確認済み休憩なしは既存の0分組で明示。休憩を捏造しない。
    if(autoBreakDay(date)){
      const p=placeBreak(start,end,0);if(!p)return null;
      points.push({kind:'break_start',minute:p[0]},{kind:'break_end',minute:p[1]});
    }
  }else return null;
  points.push({kind:'out',minute:end});
  if(!points.every((p,i)=>canPunch(points.slice(0,i),p.kind)))return null;
  const sum=summarizeDay(points,{date,isPast:true});
  if(!sum.complete||sum.workMin!==end-start-(breakMode==='actual'?breakEnd-breakStart:0))return null;
  return points;
}
export function validateAttendanceBulk(store:unknown, targets:unknown, raw:unknown, now:{date:string;minute:number}){
  if(typeof store!=='number'||!Number.isSafeInteger(store)||store<1||store>2147483647||
     !Array.isArray(targets)||targets.length<2||targets.length>MAX_BULK_ATTENDANCE||!raw||typeof raw!=='object')return null;
  const input=raw as AttendanceInput;
  if(typeof input.reason!=='string'||!input.reason.trim()||input.reason.trim().length>200||input.confirmed!==true)return null;
  const list: AttendanceTarget[]=[];
  const keys=new Set<string>();
  for(const t of targets){
    if(!t||typeof t.staffId!=='number'||!Number.isSafeInteger(t.staffId)||t.staffId<1||t.staffId>2147483647||
       typeof t.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(t.date)||t.date.slice(0,7)!==now.date.slice(0,7)||t.date>=now.date)return null;
    const d=new Date(t.date+'T00:00:00Z');
    if(Number.isNaN(d.valueOf())||d.toISOString().slice(0,10)!==t.date)return null;
    const k=t.staffId+'|'+t.date;if(keys.has(k))return null;keys.add(k);
    if(!attendancePunches(t.date,input))return null;
    if(input.end>=1440&&addDays(t.date,1)===now.date&&(input.end-1440)>now.minute)return null;
    list.push({staffId:t.staffId,date:t.date});
  }
  return {storeId:store,targets:list.sort((a,b)=>a.staffId-b.staffId||a.date.localeCompare(b.date)),input:{...input,reason:input.reason.trim()}};
}
export type ValidBulkAttendance=NonNullable<ReturnType<typeof validateAttendanceBulk>>;
