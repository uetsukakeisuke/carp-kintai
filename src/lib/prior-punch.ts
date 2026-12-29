import { autoBreakDay, canPunch, type Punch, type PunchKind } from './calc';
import { isProvisionalOut } from './work-rules';
import { pairedBreaks, validateBreakPairs } from './break-duration';

export type PriorReason='missing_out'|'open_break'|'missing_in'|'provisional';
export type PriorIssue={date:string;reason:PriorReason;pending:boolean};
type Event=Punch&{via?:string|null;original_minute?:number|null};
export const PRIOR_LABEL:Record<PriorReason,string>={missing_out:'退勤打刻なし',open_break:'休憩終了未確認',missing_in:'出勤打刻なし',provisional:'仮退勤・実績未確認'};
export const issueHref=(date:string)=>`/me/calendar?ym=${date.slice(0,7)}&d=${date}`;
const order=(a:Event,b:Event)=>a.minute-b.minute || (a.kind==='break_start'&&b.kind==='break_end'?-1:a.kind==='break_end'&&b.kind==='break_start'?1:0);

function reason(events:Event[]):PriorReason|null{
  const ps=[...events].sort(order),last=ps.at(-1);
  if(!last)return null;
  if(!ps.some(p=>p.kind==='in'))return 'missing_in';
  let open=false;
  for(const p of ps){if(p.kind==='break_start')open=true;if(p.kind==='break_end')open=false;if(p.kind==='out'&&open)return 'open_break';}
  if(open||last.kind==='break_start')return 'open_break';
  if(last.kind!=='out')return 'missing_out';
  if(ps.some(isProvisionalOut))return 'provisional';
  return null;
}
/** Simulate existing correction semantics for pending-only status; never write a punch.
 * A pending request that doesn't actually resolve the incomplete day cannot hide it.
 */
function projected(events:Event[],requests:Punch[],date:string):Event[]|null{
  let next=[...events].sort(order).map(p=>({...p}));
  const breaks=pairedBreaks(requests);
  if(autoBreakDay(date)&&breaks.length){
    next=next.filter(p=>p.kind!=='break_start'&&p.kind!=='break_end');
    if(!(breaks.length===2&&breaks.every(p=>p.minute===-1)))next.push(...breaks.map(p=>({...p,via:'correction'})));
  }
  for(const p of requests){
    if(autoBreakDay(date)&&(p.kind==='break_start'||p.kind==='break_end'))continue;
    if(p.minute===-1){next=next.filter(x=>x.kind!==p.kind);continue;}
    const i=next.findIndex(x=>x.kind===p.kind);
    if(i>=0)next[i]={...next[i],minute:p.minute,via:'correction',original_minute:next[i].minute};
    else next.push({...p,via:'correction'});
  }
  next.sort(order);
  if(next.some(p=>!Number.isInteger(p.minute)||p.minute<0||p.minute>1800))return null;
  const seq:Event[]=[];
  for(const p of next){if(!canPunch(seq,p.kind))return null;seq.push(p);}
  if(autoBreakDay(date)&&pairedBreaks(next).length&&!validateBreakPairs(next,pairedBreaks(next)))return null;
  return next;
}
export function priorIssues(
  punches:(Event&{work_date:string})[], requests:(Punch&{work_date:string})[], currentWorkDay:string,
):PriorIssue[]{
  const byDay=new Map<string,Event[]>();
  for(const p of punches){if(p.work_date>=currentWorkDay)continue;(byDay.get(p.work_date)??byDay.set(p.work_date,[]).get(p.work_date)!).push(p);}
  const pendingByDay=new Map<string,Punch[]>();
  for(const p of requests){if(p.work_date>=currentWorkDay)continue;(pendingByDay.get(p.work_date)??pendingByDay.set(p.work_date,[]).get(p.work_date)!).push(p);}
  const out:PriorIssue[]=[];
  for(const [date,ps] of byDay){
    const why=reason(ps);if(!why)continue;
    const req=pendingByDay.get(date)??[];
    const after=req.length?projected(ps,req,date):null;
    out.push({date,reason:why,pending:after!==null&&reason(after)===null});
  }
  return out.sort((a,b)=>b.date.localeCompare(a.date));
}
