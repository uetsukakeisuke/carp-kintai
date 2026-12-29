import { addDays, daysInMonth, weekday, ymd } from './time';
import { holidayName } from './holidays';
import { planCost, wageAt, type WageRate } from './calc';
import type { Window } from './forecast';
import type { OrderRow } from './kobo';
export function monthlyPeriod(y:number,m:number){const py=m===1?y-1:y,pm=m===1?12:m-1;return {open:ymd(py,pm,1),deadline:ymd(py,pm,10),draftDate:ymd(py,pm,11)};}
export function nextMonth(today:string){const [y,m]=today.split('-').map(Number);return {year:m===12?y+1:y,month:m===12?1:m+1};}
export const automatedStore=(storeId:number|null|undefined)=>process.env.MONTHLY_DRAFT_ENABLED==='1'&&Number.isInteger(storeId)&&storeId===Number(process.env.MONTHLY_DRAFT_STORE_ID);
type LedgerRow=Pick<OrderRow,'line'|'qtyN'|'supDue'|'custDue'|'fromStock'|'toStock'|'received'|'delivered'>&{identity?:string};
export function monthlyLoads(rows:LedgerRow[],from:string,to:string,shipLead:number,workdays:number[],previouslyAllocated=new Set<string>(),requireIdentity=false){
 const loads:Record<string,number>={}, issues:string[]=[], allocations:{identity:string;date:string}[]=[];
 const identities=new Set<string>();
 const working=(d:string)=>workdays.includes(weekday(d))&&!holidayName(d);
 for(const row of rows){
  if(row.delivered)continue;
  // 1個30分の検査＋出荷一式。入荷未済なら入荷日にまとめて計上し、出荷日に重複加算しない。
  const inbound=!row.fromStock&&!row.received;
  if(!inbound&&row.toStock)continue;
  if(!inbound&&row.identity&&previouslyAllocated.has(row.identity))continue;
  const due=inbound?row.supDue:row.custDue;
  if(!due){issues.push(`台帳${row.line}行：作業予定日が不明`);continue;}
  const date=inbound?due:addDays(due,-shipLead);
  if(date<from||date>to)continue;
  if(requireIdentity&&!row.identity){issues.push(`台帳${row.line}行：注文番号・品番の識別不足（重複防止のため保留）`);continue;}
  if(!Number.isSafeInteger(row.qtyN)||row.qtyN<=0){issues.push(`台帳${row.line}行：数量不明`);continue;}
  if(!working(date)){issues.push(`台帳${row.line}行：休業日の作業予定 ${date}`);continue;}
  if(row.identity){if(identities.has(row.identity)){issues.push(`台帳${row.line}行：同じ注文・品番・数量の識別が重複`);continue;}identities.add(row.identity);allocations.push({identity:row.identity,date});}
  loads[date]=(loads[date]??0)+row.qtyN*30;
 }
 return {loads,issues,allocations};
}
export function planMonthly(input:{year:number;month:number;workdays:number[];minPeople:number;loads:Record<string,number>;hopes:Window[];existing:Window[];rates:Map<number,WageRate[]>;budget:Record<string,number>}){
 const add:Window[]=[],days:{date:string;need:number;work:number;cost:number;budget:number;short:boolean;people:number}[]=[],issues:string[]=[];
 const got=new Map<number,number>();
 const cost=(w:Window)=>{const rate=wageAt(input.rates.get(w.staffId)??[],w.date);return rate===null?null:planCost({start:w.s,end:w.e,parts:w.parts},rate)};
 for(const w of input.existing){const c=cost(w);if(c)got.set(w.staffId,(got.get(w.staffId)??0)+c.workMin);}
 for(let i=1;i<=daysInMonth(input.year,input.month);i++){
  const date=ymd(input.year,input.month,i),need=input.loads[date]??0,budget=input.budget[date]??0;
  const ex=input.existing.filter(w=>w.date===date), exIds=new Set(ex.map(w=>w.staffId));let work=0,total=0,people=ex.length;
  const unknown=ex.some(w=>!cost(w));for(const w of ex){const c=cost(w);if(c){total+=c.total;work+=c.workMin;}}
  const open=input.workdays.includes(weekday(date))&&!holidayName(date);
  if(open&&unknown)issues.push(`${date}：既存シフトの時給不明`);
  const candidates=input.hopes.filter(h=>h.date===date&&!exIds.has(h.staffId)).map(h=>({...h,s:Math.max(540,h.s),e:Math.min(1080,h.e),parts:h.parts?.map(([s,e])=>[Math.max(540,s),Math.min(1080,e)] as [number,number]).filter(([s,e])=>e-s>=30)??null}));
  while(open&&!unknown&&budget>0&&total<budget&&(work<need||people<input.minPeople)){
   type Picked={w:Window;minutes:number;yen:number};
   let selected:Picked|null=null;
   const desired=Math.max(30,need-work);
   for(const h of [...candidates].sort((a,b)=>(got.get(a.staffId)??0)-(got.get(b.staffId)??0)||a.staffId-b.staffId)){
    if(exIds.has(h.staffId))continue;
    const parts=h.parts??[[h.s,h.e]];if(!parts.length)continue;
    // 希望の各連続枠から必要な長さだけ候補を作る。枠の隙間を勤務扱いにしない。
    for(const [s,e] of parts){for(let end=Math.min(e,s+540);end>=s+30;end-=15){
      const w:Window={staffId:h.staffId,date,s,e:end,parts:h.parts?[[s,end]]:null};const c=cost(w);
      if(!c||c.workMin<30||c.workMin>480||total+c.total>budget)continue;
      const option={w,minutes:c.workMin,yen:c.total};
      if(!selected||Math.abs(c.workMin-desired)<Math.abs(selected.minutes-desired))selected=option;
    }}
    if(selected)break; // 入った時間の少ない人を優先
   }
   const chosen=selected as Picked|null;if(!chosen)break;add.push(chosen.w);exIds.add(chosen.w.staffId);work+=chosen.minutes;total+=chosen.yen;people++;got.set(chosen.w.staffId,(got.get(chosen.w.staffId)??0)+chosen.minutes);
  }
  const short=open&&(work<need||people<input.minPeople);
  if(short)issues.push(`${date}：作業・人数・予算不足`);if(budget===0&&open)issues.push(`${date}：予算未設定`);
  days.push({date,need,work,cost:total,budget,short,people});
 }
 return {add,days,issues};
}
