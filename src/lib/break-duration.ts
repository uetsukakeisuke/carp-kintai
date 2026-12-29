import { placeBreak, type Punch } from './calc';

type Interval = [number,number];
type Request = Pick<Punch,'kind'|'minute'>;
const nowMin=(n:number)=>Number.isInteger(n)&&n>=0&&n<=1800;
const order=(a:Punch,b:Punch)=>a.minute-b.minute || ((a.kind==='break_start'?0:1)-(b.kind==='break_start'?0:1));
/** 実際に打刻した出勤〜退勤だけ。再出勤までの中抜けはもう勤務時間に含まれない。 */
export function closedIntervals(punches:Punch[]):Interval[]|null{
  const rows=punches.filter(p=>p.kind==='in'||p.kind==='out').sort((a,b)=>a.minute-b.minute);
  let start:number|null=null;
  const out:Interval[]=[];
  for(const p of rows){
    if(!nowMin(p.minute))return null;
    if(p.kind==='in'){if(start!==null||(out.length>0&&out.at(-1)![1]>=p.minute))return null; start=p.minute;}
    else {if(start===null||p.minute<=start)return null; out.push([start,p.minute]);start=null;}
  }
  return start===null&&out.length?out:null;
}
/** 現行スキーマでは休憩開始・終了が各出退勤時刻より内側に必要。最大値は各実績区間を合計する。 */
export function actualBreakMax(punches:Punch[]):number|null{
  const intervals=closedIntervals(punches);
  if(!intervals||!intervals.some(([s,e])=>e-s>=2))return null;
  return intervals.reduce((a,[s,e])=>a+Math.max(0,e-s-2),0);
}
/** 休憩分数のみ記録する既存仕様。実績区間に収まるよう複数の組へ分配（実時刻の主張ではない）。 */
export function allocateBreakDuration(punches:Punch[],minutes:number):Punch[]|null{
  const intervals=closedIntervals(punches), max=actualBreakMax(punches);
  if(!intervals||max===null||!Number.isInteger(minutes)||minutes<0||minutes>max)return null;
  let left=minutes;
  const result:Punch[]=[];
  for(const [s,e] of intervals){
    const cap=e-s-2;
    if(cap<0)continue;
    const take=Math.min(left,cap);
    if(take===0&&(minutes!==0||result.length>0))continue;
    const pos=placeBreak(s,e,take);
    if(!pos)return null;
    result.push({kind:'break_start',minute:pos[0]},{kind:'break_end',minute:pos[1]});
    left-=take;
    if(left===0)break;
  }
  return result.length&&left===0?result:null;
}
export function pairedBreaks<T extends Punch>(punches:T[]):T[]{
  return punches.filter(p=>p.kind==='break_start'||p.kind==='break_end').sort(order);
}
/** 開始終了の完全な組を検証。実際の勤務区間の外、退勤中の空白をまたぐ、重複は不可。 */
export function validateBreakPairs(work:Punch[],breaks:Punch[]):boolean{
  const intervals=closedIntervals(work);
  if(!intervals||!breaks.length||breaks.length%2!==0)return false;
  if(breaks.some(p=>!nowMin(p.minute)))return false;
  const sorted=[...breaks].sort(order);
  let lastEnd=-1;
  for(let i=0;i<sorted.length;i+=2){
    const a=sorted[i],b=sorted[i+1];
    if(a.kind!=='break_start'||b.kind!=='break_end'||b.minute<a.minute||a.minute<=lastEnd||
      !intervals.some(([s,e])=>s<a.minute&&b.minute<e))return false;
    lastEnd=b.minute;
  }
  return true;
}
/** 通常の修正申請と同じく最初の出退勤を変更。分割の残りの打刻には触れない。 */
export function requestedWork(punches:Punch[], requests:Request[]):Punch[]{
  let out=punches.filter(p=>p.kind==='in'||p.kind==='out').map(p=>({...p}));
  for(const p of requests.filter(p=>p.kind==='in'||p.kind==='out')){
    if(p.minute===-1){out=out.filter(x=>x.kind!==p.kind);continue;}
    const i=out.findIndex(x=>x.kind===p.kind);
    if(i>=0)out[i]={kind:p.kind,minute:p.minute};
    else out.push({kind:p.kind,minute:p.minute});
  }
  return out.sort(order);
}
export function validBreakRequest(punches:Punch[],items:Request[]):boolean {
  const bs=pairedBreaks(items);
  if(!bs.length)return true;
  if(bs.length===2&&bs[0].kind==='break_start'&&bs[1].kind==='break_end'&&bs.every(p=>p.minute===-1))return true;
  return validateBreakPairs(requestedWork(punches,items),bs);
}
