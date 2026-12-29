import type { PunchKind } from './calc';
import { decideWorkDay } from './calc';
import { addDays, hm } from './time';
import { isProvisionalOut } from './work-rules';

type Staff = { id: number; name: string; active: boolean; store_id: number | null };
type Event = { staff_id: number; store_id: number | null; work_date: string; kind: PunchKind; minute: number; via?: string; original_minute?: number | null };
type Plan = { staff_id: number; store_id: number; work_date: string; start_min: number; end_min: number; parts?: [number,number][] | null };
export type LiveState = 'working' | 'break' | 'done' | 'before' | 'absent' | 'none' | 'review' | 'gap';
export type LiveRow = { id: number; name: string; state: LiveState; detail: string; warning?: string };
export type LiveBoard = { date: string; asOf: string; rows: LiveRow[] };
export const LIVE_LABEL: Record<LiveState,string> = { working:'勤務中', break:'休憩中', done:'退勤済み', before:'未出勤（予定前）', absent:'未出勤（予定あり）', none:'予定なし・未打刻', review:'打刻要確認', gap:'中抜け・再出勤待ち' };

function add<T>(map: Map<number,T[]>, id: number, item:T) { const l=map.get(id)??[]; l.push(item); map.set(id,l); }
function ordered(ps:Event[]) { return [...ps].sort((a,b)=>a.minute-b.minute); }
function validSequence(events: Event[]) {
  let state:'none'|'work'|'break'|'done'='none';
  for(const p of events) {
    if(p.kind==='in' && (state==='none'||state==='done')) state='work';
    else if(p.kind==='break_start' && state==='work') state='break';
    else if(p.kind==='break_end' && state==='break') state='work';
    else if(p.kind==='out' && (state==='work'||state==='break')) state='done';
    else return false;
  }
  return true;
}
/** 現在の打刻状態。給与・実働確定値ではなく、本人の所在も断定しない。 */
export function attendanceLiveBoard(staff:Staff[], events:Event[], plans:Plan[], now:{date:string;minute:number}, storeId:number):LiveBoard {
  const prev=addDays(now.date,-1), eventMap=new Map<number,Event[]>(), planMap=new Map<number,Plan[]>(), relevant=new Set<number>();
  for(const p of events) if(p.work_date===prev||p.work_date===now.date) {
    add(eventMap,p.staff_id,p);
    if(p.store_id===storeId && (p.work_date===now.date || now.minute<300)) relevant.add(p.staff_id);
  }
  for(const p of plans) if(p.work_date===now.date||p.work_date===prev) {
    add(planMap,p.staff_id,p);
    if(p.store_id===storeId && (p.work_date===now.date || now.minute<300)) relevant.add(p.staff_id);
  }
  const rows=staff.filter(s=>s.active&&(s.store_id===storeId||relevant.has(s.id))).map(s=>{
    const all=eventMap.get(s.id)??[], pp=ordered(all.filter(p=>p.work_date===prev)), tp=ordered(all.filter(p=>p.work_date===now.date));
    const workday=tp.length?now:decideWorkDay(now,prev,pp.at(-1)?.kind??'none');
    const day=workday.date===prev?pp:tp;
    const last=day.at(-1), lastPrev=pp.at(-1);
    const ownPlans=(planMap.get(s.id)??[]).filter(p=>p.work_date===workday.date);
    const parts=ownPlans.flatMap(p=>p.parts?.length?p.parts:[[p.start_min,p.end_min] as [number,number]]).sort((a,b)=>a[0]-b[0]);
    const future=parts.find(([start])=>start>workday.minute);
    const priorIssue=workday.date!==prev&&lastPrev&&(lastPrev.kind!=='out'||isProvisionalOut(lastPrev)||!validSequence(pp));
    const row:LiveRow={id:s.id,name:s.name,state:'none',detail:'本日の勤務予定・打刻なし'};
    if(priorIssue) row.warning='前日の打刻要確認';
    if(day.some(isProvisionalOut)) row.warning=[row.warning,'仮退勤の確認が必要'].filter(Boolean).join('／');
    if(last) {
      const stamp=(workday.date===prev?'前日勤務 ':'')+hm(last.minute);
      if(!validSequence(day)||last.minute>workday.minute||isProvisionalOut(last)) {
        row.state='review'; row.detail=stamp+' の打刻を確認';
      } else if(last.kind==='break_start') { row.state='break'; row.detail=stamp+' から休憩'; }
      else if(last.kind==='out') { row.state=future?'gap':'done'; row.detail=stamp+' 退勤'+(future?'・次の予定 '+hm(future[0]):''); }
      else { row.state='working'; row.detail=stamp+(last.kind==='in'?' 出勤':' 休憩終了'); }
    } else if(priorIssue) { row.state='review'; row.detail='本日の打刻なし・前日の退勤等を確認'+(parts.length?'（本日予定 '+parts.map(([a,b])=>hm(a)+'〜'+hm(b)).join('／')+'）':''); }
    else if(parts.length) {
      row.state=workday.minute<parts[0][0]?'before':'absent';
      row.detail='予定 '+parts.map(([a,b])=>hm(a)+'〜'+hm(b)).join('／');
    }
    return row;
  });
  return {date:now.date,asOf:hm(now.minute),rows};
}
