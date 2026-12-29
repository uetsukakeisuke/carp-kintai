import { daysInMonth, hm, weekday, ymd } from './time';
import { planCost } from './calc';
import { assignSlots, byStaff, segmentsOf, type Slot } from './slot-rules';
import type { Part } from './shift-parts';
export type CalendarShift={staff_id:number; name:string; work_date:string; start_min:number; end_min:number; parts:Part[]|null};
export type CalendarTask={work_date:string; title:string; at_min:number|null};
export type Day={date:string; day:number; staff:{name:string; times:string[]}[]; shortages:{time:string; missing:number}[]; tasks:string[];};
export type CalendarPDFModel={ym:string;store:string;asOf:string;changed:boolean;weeks:number;offset:number;days:Day[];people:number;dates:number;staffDays:number;minutes:number;missingSlots:number;missingPeople:number};
export function calendarMonth(ym:string) {
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym))return null;
 const [year,month]=ym.split('-').map(Number);
 if(year<2000||year>2100)return null;
 const from=ymd(year,month,1),count=daysInMonth(year,month);
 return {year,month,from,to:ymd(year,month,count),count,offset:(weekday(from)+6)%7};
}
export function cleanCalendarText(s:string){return String(s).replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim();}
export function makeCalendarModel(input:{ym:string;store:string;asOf:string;changed:boolean;shifts:CalendarShift[];slots:Slot[];tasks:CalendarTask[]}):CalendarPDFModel {
 const m=calendarMonth(input.ym); if(!m)throw new Error('invalid month');
 const dates=new Set<string>(),ids=new Set<number>(),keys=new Set<string>();
 let minutes=0,staffDays=0,missingSlots=0,missingPeople=0;
 const days=Array.from({length:m.count},(_,i):Day=>{
  const date=ymd(m.year,m.month,i+1), sh=byStaff(input.shifts.filter(s=>s.work_date===date));
  const staff=sh.map(s=>{
   const name=cleanCalendarText(s.name);
   if(!name||keys.has(s.staff_id+'|'+date)||!Number.isInteger(s.start_min)||!Number.isInteger(s.end_min)||s.start_min<0||s.end_min<=s.start_min||s.end_min>2880)throw new Error('invalid shift');
   keys.add(s.staff_id+'|'+date); ids.add(s.staff_id); dates.add(date);staffDays++;
   const parts=segmentsOf({start:s.start_min,end:s.end_min,parts:s.parts});
   if(parts.some(([a,b],j)=>!Number.isInteger(a)||!Number.isInteger(b)||a<s.start_min||b>s.end_min||b<=a||j>0&&parts[j-1][1]>a))throw new Error('invalid shift parts');
   minutes+=planCost({start:s.start_min,end:s.end_min,parts:s.parts},0).workMin;
   return {name,times:parts.map(([a,b])=>hm(a)+'-'+hm(b))};
  });
  const slots=input.slots.filter(s=>s.work_date===date);
  const fills=assignSlots(slots,sh.map(s=>({start:s.start_min,end:s.end_min,parts:s.parts}))).count;
  const shortages=slots.filter(s=>s.capacity>(fills[s.id]??0)).map(s=>{
   const missing=s.capacity-(fills[s.id]??0);missingSlots++;missingPeople+=missing;
   return {time:hm(s.start_min)+'-'+hm(s.end_min),missing};
  });
  const tasks=input.tasks.filter(t=>t.work_date===date).map(t=>(t.at_min===null?'':hm(t.at_min)+' ')+cleanCalendarText(t.title)).filter(Boolean);
  return {date,day:i+1,staff,shortages,tasks};
 });
 return {ym:input.ym,store:cleanCalendarText(input.store),asOf:input.asOf,changed:input.changed,weeks:Math.ceil((m.offset+m.count)/7),offset:m.offset,days,people:ids.size,dates:dates.size,staffDays,minutes,missingSlots,missingPeople};
}
