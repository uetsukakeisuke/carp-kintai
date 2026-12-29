import { requireManager } from '@/lib/auth';
import { sql } from '@/lib/db';
import { listStores, listStaff, punchesBetween, publishedShifts, listCorrections } from '@/lib/data';
import { summarizeDay } from '@/lib/calc';
import { jstParts, daysInMonth, ymd, weekday } from '@/lib/time';
import { tasksOfStore } from '@/lib/tasks';
import { holidayName } from '@/lib/holidays';
import { AttendanceTabs } from '../AttendanceTabs';
import { Findings } from '../Findings';
import { anomaliesFor } from '@/lib/anomaly-data';
import { MonthGrid, type Cell, type GridDay, type GridRow } from './MonthGrid';

// 勤怠実績の月の一覧（スタッフ × 日）。出退勤・勤務時間・シフトを切り替えて見る
export default async function AttendanceMonthPage({ searchParams }: { searchParams: Promise<{ ym?: string; store?: string }> }) {
  await requireManager();
  const sp = await searchParams;
  const now = jstParts();
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? '') ? sp.ym! : now.date.slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const from = ymd(y, m, 1), to = ymd(y, m, daysInMonth(y, m));
  const stores = await listStores();
  const store = stores.find((s) => s.id === Number(sp.store)) ?? stores[0];
  const currentMonth=ym===now.date.slice(0,7);
  const [staffAll, punches, shifts, pending, tasks, found, blocked, slips] = await Promise.all([
    listStaff({ includeInactive: true }), punchesBetween(from, to), publishedShifts(from, to, { storeId: store?.id }),
    listCorrections({ status: 'pending' }), store ? tasksOfStore(store.id, from, to) : Promise.resolve([]),
    anomaliesFor(store?.id ?? null, from, to),
    currentMonth ? sql<{staff_id:number; work_date:string}[]>`select staff_id, work_date from punches where work_date between ${from} and ${to} union select staff_id, work_date from correction_requests where work_date between ${from} and ${to}` : Promise.resolve([]),
    currentMonth ? sql`select id from payslips where work_year=${y} and work_month=${m} limit 1` : Promise.resolve([]),
  ]);
  // この店のスタッフ＋この店で打刻した人（ほかの店の人の応援も入れる）
  const inStore = (p: { store_id: number | null; staff_id: number }) => p.store_id === store?.id || (p.store_id === null && staffAll.find((s) => s.id === p.staff_id)?.store_id === store?.id);
  const ps = punches.filter(inStore);
  const ids = new Set([...staffAll.filter((s) => s.active && s.store_id === store?.id).map((s) => s.id), ...ps.map((p) => p.staff_id), ...shifts.map((s) => s.staff_id)]);
  const staff = staffAll.filter((s) => ids.has(s.id));

  const days: GridDay[] = Array.from({ length: daysInMonth(y, m) }, (_, i) => {
    const d = ymd(y, m, i + 1);
    return {
      d, n: i + 1, wd: weekday(d), holiday: holidayName(d), today: d === now.date,
      events: tasks.filter((t) => t.work_date === d && t.staff_id === null).map((t) => t.title),
    };
  });
  const rows: GridRow[] = staff.map((s) => {
    const cells: Record<string, Cell> = {};
    for (const day of days) {
      const dp = ps.filter((p) => p.staff_id === s.id && p.work_date === day.d);
      const sh = shifts.find((x) => x.staff_id === s.id && x.work_date === day.d);
      if (!dp.length && !sh) continue;
      const sum = summarizeDay(dp, { date: day.d, isPast: day.d < now.date, now: day.d === now.date ? now.minute : null, plan: sh ? { start: sh.start_min, end: sh.end_min } : null });
      cells[day.d] = {
        in: sum.firstIn, out: sum.lastOut, work: dp.length ? sum.workMin : 0, brk: sum.breakMin, state: sum.state,
        plan: sh ? [sh.start_min, sh.end_min] : null,
        fixed: dp.some((p) => p.original_minute !== null || !!p.correction_reason) || undefined,
        auto: dp.some((p) => p.via === 'auto') || undefined,
        req: pending.some((q) => q.staff_id === s.id && q.work_date === day.d) || undefined,
        face: dp.some((p) => p.face === 'mismatch' || p.face === 'skipped' || p.face === 'reregistered') || undefined,
        issues: found.filter((f) => f.staffId === s.id && f.date === day.d && f.level !== 'info').map((f) => `${f.level}:${f.code}:${f.text}`),
      };
    }
    return { id: s.id, name: s.name, cells, home: s.store_id === store?.id, active: s.active };
  });

  return (
    <>
      <AttendanceTabs active="month" store={store?.id} />
      <Findings items={found} storeId={store?.id} title={`${m}月の勤怠の自動チェック`} />
      <MonthGrid key={`${store?.id}-${ym}`} bulkAllowed={!!store && currentMonth && !slips.length} blocked={blocked.map(x=>`${x.staff_id}|${x.work_date}`)} nowMinute={now.minute} ym={ym} stores={stores.map((s) => ({ id: s.id, name: s.name }))} storeId={store?.id ?? 0} days={days} rows={rows} today={now.date} />
    </>
  );
}
