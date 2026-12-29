import { attendanceHistoryStart, showingDetails } from '@/lib/initial-view';
import Link from '@/components/IntentLink';
import { requireManager } from '@/lib/auth';
import { sql } from '@/lib/db';
import { listStores, listStaff, punchesBetween, publishedShifts, listCorrections } from '@/lib/data';
import { summarizeDay } from '@/lib/calc';
import { jstParts, daysInMonth, ymd, weekday, addDays } from '@/lib/time';
import { tasksOfStore } from '@/lib/tasks';
import { holidayName } from '@/lib/holidays';
import { AttendanceTabs } from '../AttendanceTabs';
import { LiveAttendance } from '../LiveAttendance';
import { MonthlyBudgetOverview } from '../MonthlyBudgetOverview';
import { Findings } from '../Findings';
import { FaceCheckOverview } from '../FacePunchDetails';
import { faceEventText, needsFaceReview } from '@/lib/punch-face-detail';
import { anomaliesFromReads } from '@/lib/anomaly-data';
import { groupByKey, firstByKey, staffDateKey } from '@/lib/attendance-index';
import { MonthGrid, type Cell, type GridDay, type GridRow } from './MonthGrid';

// 勤怠実績の月の一覧（スタッフ × 日）。出退勤・勤務時間・シフトを切り替えて見る
export default async function AttendanceMonthPage({ searchParams }: { searchParams: Promise<{ ym?: string; store?: string; review?: string }> }) {
  await requireManager();
  const sp = await searchParams;
  const now = jstParts();
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? '') ? sp.ym! : now.date.slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const from = ymd(y, m, 1), to = ymd(y, m, daysInMonth(y, m));
  const stores = await listStores();
  const store = stores.find((s) => s.id === Number(sp.store)) ?? stores[0];
  const currentMonth=ym===now.date.slice(0,7), extendedReview=showingDetails(sp.review);
  const [staffAll, historyPunches, shifts, pending, tasks, blocked, slips] = await Promise.all([
    listStaff({ includeInactive: true }), punchesBetween(attendanceHistoryStart(from,sp.review), to), publishedShifts(from, to, { storeId: store?.id }),
    listCorrections({ status: 'pending' }), store ? tasksOfStore(store.id, from, to) : Promise.resolve([]),
    currentMonth ? sql<{staff_id:number; work_date:string}[]>`select staff_id, work_date from punches where work_date between ${from} and ${to} union select staff_id, work_date from correction_requests where work_date between ${from} and ${to}` : Promise.resolve([]),
    currentMonth ? sql`select id from payslips where work_year=${y} and work_month=${m} limit 1` : Promise.resolve([]),
  ]);
  const punches = historyPunches.filter(p => p.work_date >= from);
  const found = extendedReview ? anomaliesFromReads(store?.id ?? null, from, to, staffAll, historyPunches, shifts, now.date) : [];
  const staffHomes = new Map(staffAll.map(s => [s.id, s.store_id]));
  // この店のスタッフ＋この店で打刻した人（ほかの店の人の応援も入れる）
  const inStore = (p: { store_id: number | null; staff_id: number }) => p.store_id === store?.id || (p.store_id === null && staffHomes.get(p.staff_id) === store?.id);
  const ps = punches.filter(inStore);
  const ids = new Set([...staffAll.filter((s) => s.active && s.store_id === store?.id).map((s) => s.id), ...ps.map((p) => p.staff_id), ...shifts.map((s) => s.staff_id)]);
  const staff = staffAll.filter((s) => ids.has(s.id));

  const punchesByDay = groupByKey(ps, p => staffDateKey(p.staff_id, p.work_date));
  const shiftByDay = firstByKey(shifts, s => staffDateKey(s.staff_id, s.work_date));
  const requestsByDay = new Set(pending.map(q => staffDateKey(q.staff_id, q.work_date)));
  const issuesByDay = groupByKey(found.filter(f => f.level !== 'info'), f => staffDateKey(f.staffId, f.date));
  const tasksByDay = groupByKey(tasks.filter(t => t.staff_id === null), t => t.work_date);
  const days: GridDay[] = Array.from({ length: daysInMonth(y, m) }, (_, i) => {
    const d = ymd(y, m, i + 1);
    return {
      d, n: i + 1, wd: weekday(d), holiday: holidayName(d), today: d === now.date,
      events: (tasksByDay.get(d) ?? []).map((t) => t.title),
    };
  });
  const rows: GridRow[] = staff.map((s) => {
    const cells: Record<string, Cell> = {};
    for (const day of days) {
      const k = staffDateKey(s.id, day.d);
      const dp = punchesByDay.get(k) ?? [];
      const sh = shiftByDay.get(k);
      if (!dp.length && !sh) continue;
      const sum = summarizeDay(dp, { date: day.d, isPast: day.d < now.date, now: day.d === now.date ? now.minute : null, plan: sh ? { start: sh.start_min, end: sh.end_min } : null });
      cells[day.d] = {
        in: sum.firstIn, out: sum.lastOut, work: dp.length ? sum.workMin : 0, brk: sum.breakMin, state: sum.state,
        plan: sh ? [sh.start_min, sh.end_min] : null,
        fixed: dp.some((p) => p.original_minute !== null || !!p.correction_reason) || undefined,
        auto: dp.some((p) => p.via === 'auto') || undefined,
        req: requestsByDay.has(k) || undefined,
        face: dp.some((p) => needsFaceReview(p.face)) || undefined,
        faceDetails: dp.filter(p=>needsFaceReview(p.face)).map(faceEventText),
        issues: (issuesByDay.get(k) ?? []).map((f) => `${f.level}:${f.code}:${f.text}`),
      };
    }
    return { id: s.id, name: s.name, cells, home: s.store_id === store?.id, active: s.active };
  });

  return (
    <>
      <AttendanceTabs active="month" store={store?.id} />
      {store && <LiveAttendance key={store.id} storeId={store.id} />}
      <MonthlyBudgetOverview store={store} ym={ym} now={now} />
      <div className="attendance-quick"><Link className="btn ghost" href={`/manage/attendance/month?store=${store?.id}&ym=${ym}${extendedReview?'':'&review=1'}`}>{extendedReview?'通常表示に戻す':'詳細自動チェック（過去履歴）'}</Link></div>
      {extendedReview && <Findings items={found} storeId={store?.id} title={`${m}月の勤怠の自動チェック`} />}
      <FaceCheckOverview punches={ps} staff={staff} storeId={store?.id} period={`${m}月`} />
      <MonthGrid key={`${store?.id}-${ym}`} bulkAllowed={!!store && currentMonth && !slips.length} blocked={blocked.map(x=>`${x.staff_id}|${x.work_date}`)} nowMinute={now.minute} ym={ym} stores={stores.map((s) => ({ id: s.id, name: s.name }))} storeId={store?.id ?? 0} days={days} rows={rows} today={now.date} />
    </>
  );
}
