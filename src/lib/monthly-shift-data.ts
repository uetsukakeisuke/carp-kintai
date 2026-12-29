import 'server-only';
import {createHash} from 'node:crypto';
import {sql} from './db';
import {latestSnapshot} from './ledger';
import {buildReport} from './kobo';
import {forecastParams} from './forecast-data';
import {readParts,LOCK,monthKey} from './data';
import {monthlyPeriod,nextMonth,monthlyLoads,planMonthly,automatedStore} from './monthly-shift';
import {jstParts,daysInMonth,ymd,weekday} from './time';
import type {Window} from './forecast';
import type {WageRate} from './calc';
type CostRate=WageRate&{staff_id:number};
export type MonthlyResult={status:"skipped"|"already"|"blocked"|"draft";storeId:number;year:number;month:number;reason?:string;added?:number;issues?:string[]};
export async function monthlyDraftRun(now=new Date()):Promise<MonthlyResult>{
 const today=jstParts(now).date,{year,month}=nextMonth(today),period=monthlyPeriod(year,month);
 const storeId=Number(process.env.MONTHLY_DRAFT_STORE_ID);
 if(!automatedStore(storeId)||Number(today.slice(8))!==11)return {status:'skipped',year,month,storeId};
 const from=ymd(year,month,1),to=ymd(year,month,daysInMonth(year,month));
 const [snap,setting]=await Promise.all([latestSnapshot(),forecastParams()]);
 if(!snap||!setting.ready||now.getTime()-new Date(snap.received_at).getTime()>48*3600000||now.getTime()<new Date(snap.received_at).getTime())return {status:'blocked',year,month,storeId,reason:'台帳未着・48時間超過または予測設定不明'};
 const report=buildReport(snap.orders,[],today);
 if(!report.rows.length)return {status:'blocked',year,month,storeId,reason:'台帳の注文行を確認できない'};
 const source=report.rows.map(r=>({...r,identity:r.orderNo&&r.part?createHash('sha256').update(JSON.stringify([r.orderNo,r.part,r.customer,r.qtyN])).digest('hex'):undefined}));
 return await sql.begin(async tx=>{
  await tx`select pg_advisory_xact_lock(${LOCK.month},${monthKey(storeId,year,month)})`;
  // Manual edits also touch these tables; short-lived read/write lock prevents concurrent budget overshoot.
  await tx`lock table shifts, published_shifts, daily_budgets, wage_rates, shift_hopes, hope_submissions, shift_periods, staff, stores in share row exclusive mode`;
  const [run]=await tx`select store_id from monthly_shift_runs where store_id=${storeId} and year=${year} and month=${month}`;
  if(run)return {status:'already',year,month,storeId};
  const prev=await tx<{allocations:string[]}[]>`select allocations from monthly_shift_runs where store_id=${storeId} and (year*12+month)<${year*12+month}`;
  const prior=new Set(prev.flatMap(r=>r.allocations??[]));
  const load=monthlyLoads(source,from,to,setting.params.shipLead,setting.params.workdays,prior,true);
  if(load.issues.length)return {status:'blocked',year,month,storeId,reason:load.issues.join('／')};
  const [st]=await tx<{id:number;budget_weekday:number;budget_friday:number;budget_weekend:number}[]>`select id,budget_weekday,budget_friday,budget_weekend from stores where id=${storeId} and active`;
  if(!st)return {status:'blocked',year,month,storeId,reason:'店舗未設定'};
  const [pr]=await tx<{status:string;hope_open:string|null;hope_deadline:string|null}[]>`select status,hope_open::text,hope_deadline::text from shift_periods where store_id=${storeId} and year=${year} and month=${month}`;
  if(pr&&(pr.status!=='draft'||(pr.hope_open&&pr.hope_open!==period.open)||(pr.hope_deadline&&pr.hope_deadline!==period.deadline)))return {status:'blocked',year,month,storeId,reason:'公開済または個別募集期間あり'};
  if((await tx`select 1 from published_shifts where store_id=${storeId} and work_date between ${from} and ${to} limit 1`).length)return {status:'blocked',year,month,storeId,reason:'公開済シフトあり'};
  const staff=await tx<{id:number}[]>`select id from staff where store_id=${storeId} and active and pay_type='hourly'`;
  const ids=staff.map(s=>s.id);if(!ids.length)return {status:'blocked',year,month,storeId,reason:'対象スタッフなし'};
  const [hopes,existing,rates,budgets]=await Promise.all([
   tx<{staff_id:number;work_date:string;start_min:number;end_min:number;parts:unknown}[]>`select h.staff_id,h.work_date::text,h.start_min,h.end_min,to_jsonb(h)->'parts' as parts from shift_hopes h join hope_submissions sub on sub.staff_id=h.staff_id and sub.year=${year} and sub.month=${month} where h.staff_id=any(${ids}::int[]) and h.work_date between ${from} and ${to}`,
   tx<{staff_id:number;work_date:string;start_min:number;end_min:number;parts:unknown}[]>`select s.staff_id,s.work_date::text,s.start_min,s.end_min,to_jsonb(s)->'parts' as parts from shifts s where s.store_id=${storeId} and s.work_date between ${from} and ${to}`,
   tx<CostRate[]>`select staff_id,effective_from::text,hourly from wage_rates where staff_id=any(${ids}::int[]) or staff_id in (select staff_id from shifts where store_id=${storeId} and work_date between ${from} and ${to})`,
   tx<{work_date:string;amount:number}[]>`select work_date::text,amount from daily_budgets where store_id=${storeId} and work_date between ${from} and ${to}`,
  ]);
  const W=(r:typeof hopes[number]):Window=>({staffId:r.staff_id,date:r.work_date,s:r.start_min,e:r.end_min,parts:readParts(r.parts)});
  const byRate=new Map<number,WageRate[]>();for(const r of rates){const a=byRate.get(r.staff_id)??[];a.push(r);byRate.set(r.staff_id,a);}
  const bud:Record<string,number>={};for(let i=1;i<=daysInMonth(year,month);i++){const d=ymd(year,month,i),w=weekday(d);bud[d]=w===0||w===6?st.budget_weekend:w===5?st.budget_friday:st.budget_weekday;}for(const b of budgets)bud[b.work_date]=b.amount;
  const plan=planMonthly({year,month,workdays:setting.params.workdays,minPeople:setting.params.minPeople,loads:load.loads,hopes:hopes.map(W),existing:existing.map(W),rates:byRate,budget:bud});
  await tx`insert into shift_periods(store_id,year,month,hope_open,hope_deadline) values(${storeId},${year},${month},${period.open},${period.deadline}) on conflict(store_id,year,month) do update set hope_open=excluded.hope_open,hope_deadline=excluded.hope_deadline`;
  const A=plan.add;
  const inserted=A.length?await tx<{staff_id:number;work_date:string}[]>`insert into shifts(staff_id,store_id,work_date,start_min,end_min,parts)
   select u.staff_id,${storeId},u.work_date,u.start_min,u.end_min,nullif(u.parts,'')::jsonb
   from unnest(${A.map(w=>w.staffId)}::int[],${A.map(w=>w.date)}::date[],${A.map(w=>w.s)}::int[],${A.map(w=>w.e)}::int[],${A.map(w=>w.parts?JSON.stringify(w.parts):'')}::text[]) as u(staff_id,work_date,start_min,end_min,parts)
   on conflict(staff_id,work_date) do nothing returning staff_id,work_date::text`: [];
  const added=inserted.length,keys=new Set(inserted.map(r=>r.staff_id+'|'+r.work_date));
  const conflicts=A.filter(w=>!keys.has(w.staffId+'|'+w.date)).map(w=>w.date+'：他店舗等の既存シフトを保護');
  const issues=[...plan.issues,...conflicts];
  // Only mark identity as allocated for days whose workload (not just headcount) is fully covered.
  // If any insert conflicts, don't claim coverage for that day.
  const covered=new Set(plan.days.filter(d=>d.work>=d.need&&!conflicts.some(v=>v.startsWith(d.date))).map(d=>d.date));
  const allocations=load.allocations.filter(a=>covered.has(a.date)).map(a=>a.identity);
  await tx`insert into monthly_shift_runs(store_id,year,month,ledger_id,added,issues,savings,allocations) values(${storeId},${year},${month},${snap.id},${added},${JSON.stringify(issues)}::jsonb,${JSON.stringify(plan.days)}::jsonb,${JSON.stringify(allocations)}::jsonb)`;
  await tx`insert into audit_log(actor_id,action,detail) values(null,'monthly_shift_draft',${JSON.stringify({storeId,year,month,added,issues})}::jsonb)`;
  return {status:'draft',storeId,year,month,added,issues};
 });
}
