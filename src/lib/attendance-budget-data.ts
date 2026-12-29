import 'server-only';
import { sql } from './db';
import { readParts } from './data';
import { buildAttendanceBudget, type BudgetSource, type BudgetStore } from './attendance-budget';
import { addDays, DAY_BOUNDARY_MIN, daysInMonth, ymd } from './time';

/** 画面を待たせない別の server component から使用。狭い項目のみを1往復で読み取る。 */
export async function attendanceBudget(month: string, store: BudgetStore, now: { date: string; minute: number }) {
  const [y,m] = month.split('-').map(Number), first = ymd(y,m,1), last = ymd(y,m,daysInMonth(y,m));
  const to = now.date < first ? addDays(first,-1) : now.date <= last ? now.date : now.minute < DAY_BOUNDARY_MIN && now.date === addDays(last,1) ? now.date : last;
  // Plans are the edit board's active-home-staff drafts (not staff-facing publication).
  // Touch only SELECTs. Personal names, photo data, pay slips, and payment information are not fetched.
  const [r] = await sql<{ source: BudgetSource }[]>`
    with eligible as (
      select st.id, st.active, st.store_id, st.pay_type from staff st
      where (st.active and st.store_id=${store.id}) or exists (
        select 1 from punches p where p.staff_id=st.id and not p.voided
        and p.work_date between ${first} and ${to}
        and coalesce(p.store_id, st.store_id)=${store.id}
      ) or exists (select 1 from published_shifts p where p.staff_id=st.id and p.store_id=${store.id} and p.work_date between ${first} and ${last})
    )
    select jsonb_build_object(
      'staff', coalesce((select jsonb_agg(to_jsonb(e)) from eligible e), '[]'::jsonb),
      'punches', coalesce((select jsonb_agg(jsonb_build_object('staff_id',p.staff_id,'work_date',p.work_date,'store_id',p.store_id,'kind',p.kind,'minute',p.minute) order by p.work_date,p.minute,p.id)
        from punches p join eligible e on e.id=p.staff_id
        where not p.voided and p.work_date between ${first} and ${to} and coalesce(p.store_id,e.store_id)=${store.id}), '[]'::jsonb),
      'shifts', coalesce((select jsonb_agg(jsonb_build_object('staff_id',s.staff_id,'work_date',s.work_date,'start_min',s.start_min,'end_min',s.end_min,'parts',to_jsonb(s)->'parts'))
        from shifts s join eligible e on e.id=s.staff_id where e.active and e.store_id=${store.id} and s.store_id=${store.id} and s.work_date between ${first} and ${last}), '[]'::jsonb),
      'published', coalesce((select jsonb_agg(jsonb_build_object('staff_id',s.staff_id,'work_date',s.work_date,'start_min',s.start_min,'end_min',s.end_min,'parts',to_jsonb(s)->'parts'))
        from published_shifts s join eligible e on e.id=s.staff_id where s.store_id=${store.id} and s.work_date between ${first} and ${last}), '[]'::jsonb),
      'rates', coalesce((select jsonb_agg(jsonb_build_object('staff_id',w.staff_id,'effective_from',w.effective_from,'hourly',w.hourly))
        from wage_rates w join eligible e on e.id=w.staff_id where e.pay_type='hourly'), '[]'::jsonb),
      'overrides', coalesce((select jsonb_agg(jsonb_build_object('work_date',b.work_date,'amount',b.amount)) from daily_budgets b where b.store_id=${store.id} and b.work_date between ${first} and ${last}), '[]'::jsonb)
    ) as source`;
  if (!r?.source) throw new Error('月間人件費の取得に失敗しました');
  return buildAttendanceBudget(month,store,{...r.source,shifts:r.source.shifts.map(s=>({...s,parts:readParts(s.parts)})),published:r.source.published?.map(s=>({...s,parts:readParts(s.parts)}))},now);
}
