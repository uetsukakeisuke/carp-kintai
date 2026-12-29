// 勤怠実績とシフト画面を同じ「時給×実働」の基準で比較する。給与明細・確定値は変更しない。
import { laborCost, planCost, summarizeDay, wageAt, type Punch, type WageRate } from './calc';
import { addDays, DAY_BOUNDARY_MIN, daysInMonth, weekday, ymd } from './time';

export type BudgetStaff = { id: number; active: boolean; store_id: number | null; pay_type: 'hourly' | 'monthly' };
export type BudgetPunch = Punch & { staff_id: number; work_date: string; store_id: number | null };
export type BudgetShift = { staff_id: number; work_date: string; start_min: number; end_min: number; parts?: [number, number][] | null };
export type BudgetRate = WageRate & { staff_id: number };
export type BudgetOverride = { work_date: string; amount: number };
export type BudgetStore = { id: number; budget_weekday: number; budget_friday: number; budget_weekend: number };
export type BudgetSource = { staff: BudgetStaff[]; punches: BudgetPunch[]; shifts: BudgetShift[]; published?: BudgetShift[]; rates: BudgetRate[]; overrides: BudgetOverride[] };
export type BudgetDay = { date: string; budget: number; plan: number; published: number; actual: number; elapsed: boolean; incomplete: number; missingRate: number; planMissingRate: number; publishedMissingRate: number; live: number };
export type AttendanceBudget = {
  month: string; actualThrough: string | null; monthPlan: number; planThrough: number; publishedMonth: number; publishedThrough: number; budgetThrough: number;
  actual: number; budget: number; incomplete: number; missingRate: number; planMissingRate: number; publishedMissingRate: number; live: number;
  days: BudgetDay[];
};

/** 月給、割増、交通費、税・控除等は対象外。過去の退勤漏れは推定せず除外し、明示する。 */
export function buildAttendanceBudget(month: string, store: BudgetStore, x: BudgetSource, now: {date: string; minute: number}): AttendanceBudget {
  const [year, mon] = month.split('-').map(Number);
  const last = ymd(year, mon, daysInMonth(year, mon));
  const actualThrough = now.date < month + '-01' ? null : now.date < last ? now.date : last;
  const staff = new Map(x.staff.map(s => [s.id, s]));
  const rates = new Map<number, WageRate[]>();
  for (const r of x.rates) { const m = rates.get(r.staff_id) ?? []; m.push(r); rates.set(r.staff_id, m); }
  const override = new Map(x.overrides.map(r => [r.work_date, r.amount]));
  const days = Array.from({length: daysInMonth(year, mon)}, (_, i): BudgetDay => {
    const date = ymd(year, mon, i + 1), w = weekday(date);
    return { date, budget: override.get(date) ?? (w === 0 || w === 6 ? store.budget_weekend : w === 5 ? store.budget_friday : store.budget_weekday),
      plan: 0, published: 0, actual: 0, elapsed: actualThrough !== null && date <= actualThrough, incomplete: 0, missingRate: 0, planMissingRate: 0, publishedMissingRate: 0, live: 0 };
  });
  const byDate = new Map(days.map(d => [d.date, d]));
  // シフト管理画面と同じ、選択店舗・現役スタッフの最新編集済シフト（下書きも含む）
  for (const p of x.shifts) {
    const st = staff.get(p.staff_id), d = byDate.get(p.work_date);
    if (!d || !st || !st.active || st.store_id !== store.id || st.pay_type !== 'hourly') continue;
    const wage = wageAt(rates.get(st.id) ?? [], d.date);
    if (wage === null) { d.planMissingRate++; continue; }
    d.plan += planCost({ start: p.start_min, end: p.end_min, parts: p.parts }, wage).total;
  }
  // 公開済シフトは勤怠日別の予定と同じ店舗のもの。過去に退職した人・応援も含める。
  for (const p of x.published ?? []) {
    const st = staff.get(p.staff_id), d = byDate.get(p.work_date);
    if (!d || !st || st.pay_type !== 'hourly') continue;
    const wage = wageAt(rates.get(st.id) ?? [], d.date);
    if (wage === null) { d.publishedMissingRate++; continue; }
    d.published += planCost({start:p.start_min,end:p.end_min,parts:p.parts},wage).total;
  }
  // 実績は、応援でこの店舗に打刻した人・過去の退職者も含む（null 店舗は所属店舗）。
  const groups = new Map<string, BudgetPunch[]>();
  const todayWorkers = new Set<number>();
  for (const p of x.punches) {
    const st = staff.get(p.staff_id);
    if (!st || st.pay_type !== 'hourly' || (p.store_id ?? st.store_id) !== store.id) continue;
    // 月末の翌日深夜も「今日の打刻の有無」に限って参照。金額集計には入れない。
    if (p.work_date === now.date) todayWorkers.add(p.staff_id);
    if (!byDate.get(p.work_date)?.elapsed) continue;
    const key = p.staff_id + '|' + p.work_date;
    const ps = groups.get(key) ?? []; ps.push(p); groups.set(key, ps);
  }
  for (const ps of groups.values()) {
    const d = byDate.get(ps[0].work_date)!;
    const id = ps[0].staff_id;
    const lastPunch = [...ps].sort((a,b) => a.minute-b.minute).at(-1)!;
    const overnightActive = now.minute < DAY_BOUNDARY_MIN && d.date === addDays(now.date,-1) && !todayWorkers.has(id) && lastPunch.kind !== 'out';
    const active = d.date === now.date || overnightActive;
    const result = summarizeDay(ps, {date: d.date, isPast: !active, now: active ? now.minute + (overnightActive ? 1440 : 0) : null});
    if (result.firstIn === null || (!active && !result.complete)) { d.incomplete++; continue; }
    const wage = wageAt(rates.get(id) ?? [], d.date);
    if (wage === null) { d.missingRate++; continue; }
    d.actual += laborCost(result.workMin, wage);
    if (active && !result.complete) d.live++;
  }
  return {
    month, actualThrough, days,
    monthPlan: days.reduce((a,d)=>a+d.plan,0),
    planThrough: days.reduce((a,d)=>a+(d.elapsed ? d.plan : 0),0),
    publishedMonth: days.reduce((a,d)=>a+d.published,0),
    publishedThrough: days.reduce((a,d)=>a+(d.elapsed ? d.published : 0),0),
    budgetThrough: days.reduce((a,d)=>a+(d.elapsed ? d.budget : 0),0),
    actual: days.reduce((a,d)=>a+d.actual,0),
    budget: days.reduce((a,d)=>a+d.budget,0),
    incomplete: days.reduce((a,d)=>a+d.incomplete,0),
    missingRate: days.reduce((a,d)=>a+d.missingRate,0),
    planMissingRate: days.reduce((a,d)=>a+d.planMissingRate,0),
    publishedMissingRate: days.reduce((a,d)=>a+d.publishedMissingRate,0),
    live: days.reduce((a,d)=>a+d.live,0),
  };
}
