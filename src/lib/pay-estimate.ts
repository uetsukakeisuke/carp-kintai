import { summarizeDay, wageAt, laborCost, type Punch, type WageRate } from './calc';

export interface EstimateDay { date: string; punches: Punch[] }
export interface EstimateGroup { hourly: number; minutes: number; amount: number }
export interface PayEstimate {
  month: string; minutes: number; amount: number; days: number;
  groups: EstimateGroup[]; missingDates: string[]; missingRateDates: string[];
  hasRate: boolean; live: { date: string; minutes: number; amount: number } | null;
}

/** 当月の税・控除前基本給の目安。正式給与とは独立した読み取り専用計算。 */
export function estimateMonth(month: string, days: EstimateDay[], rates: WageRate[], active: {date: string; minute: number}): PayEstimate {
  const groups = new Map<number, number>();
  const missingDates: string[] = [], missingRateDates: string[] = [];
  let minutes = 0, count = 0, live: PayEstimate['live'] = null;
  for (const day of days.filter(d => d.date.startsWith(month + '-') && d.date <= active.date).sort((a,b) => a.date.localeCompare(b.date))) {
    if (!day.punches.some(p => p.kind === 'in')) {
      if (day.punches.length) missingDates.push(day.date);
      continue;
    }
    const isActive = day.date === active.date;
    const s = summarizeDay(day.punches, {date: day.date, isPast: !isActive, now: isActive ? active.minute : null});
    if (!s.complete && !isActive) { missingDates.push(day.date); continue; }
    minutes += s.workMin; count++;
    const rate = wageAt(rates, day.date);
    if (rate === null) { missingRateDates.push(day.date); continue; }
    groups.set(rate, (groups.get(rate) ?? 0) + s.workMin);
    if (!s.complete && isActive) live = {date: day.date, minutes: s.workMin, amount: laborCost(s.workMin, rate)};
  }
  const detail = [...groups].map(([hourly, minutes]) => ({hourly, minutes, amount: laborCost(minutes, hourly)}));
  return {month, minutes, days: count, amount: detail.reduce((a,g)=>a+g.amount,0), groups: detail, missingDates, missingRateDates, hasRate: rates.length > 0, live};
}
