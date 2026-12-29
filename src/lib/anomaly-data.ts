import 'server-only';
import { punchesBetween, publishedShifts, listStaff, type PunchRow, type ShiftCell, type StaffRow } from './data';
import { addDays, jstParts } from './time';
import { findAnomalies, type Finding } from './anomaly';

/** 店（なければ全店）の期間の自動チェック。「いつもの時間」は前の60日から */
export async function anomaliesFor(storeId: number | null, from: string, to: string): Promise<(Finding & { name: string })[]> {
  const [staff, punches, shifts] = await Promise.all([
    listStaff({ includeInactive: true }), punchesBetween(addDays(from, -60), to), publishedShifts(from, to, storeId ? { storeId } : {}),
  ]);
  return anomaliesFromReads(storeId, from, to, staff, punches, shifts);
}

/** 既に読み込んだデータを再利用し、同じ打刻・公開シフトの問い合わせを重複させない。 */
export function anomaliesFromReads(storeId: number | null, from: string, to: string, staff: Pick<StaffRow, 'id' | 'name' | 'store_id'>[], punches: PunchRow[], shifts: ShiftCell[], today = jstParts().date): (Finding & { name: string })[] {
  const home = new Map(staff.map((s) => [s.id, s.store_id]));
  const mine = (p: { store_id: number | null; staff_id: number }) => !storeId || p.store_id === storeId || (p.store_id === null && home.get(p.staff_id) === storeId);
  const historyFrom = addDays(from, -60);
  const ps = punches.filter(p => mine(p) && p.work_date >= historyFrom && p.work_date <= to);
  const name = new Map(staff.map((s) => [s.id, s.name]));
  return findAnomalies({
    punches: ps.filter((p) => p.work_date >= from), history: ps.filter((p) => p.work_date < from), shifts, from, to, today,
  }).map((f) => ({ ...f, name: name.get(f.staffId) ?? '' }));
}
