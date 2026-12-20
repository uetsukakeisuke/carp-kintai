import 'server-only';
import { punchesBetween, publishedShifts, listStaff } from './data';
import { addDays, jstParts } from './time';
import { findAnomalies, type Finding } from './anomaly';

/** 店（なければ全店）の期間の自動チェック。「いつもの時間」は前の60日から */
export async function anomaliesFor(storeId: number | null, from: string, to: string): Promise<(Finding & { name: string })[]> {
  const [staff, punches, shifts] = await Promise.all([
    listStaff({ includeInactive: true }), punchesBetween(addDays(from, -60), to), publishedShifts(from, to, storeId ? { storeId } : {}),
  ]);
  const home = new Map(staff.map((s) => [s.id, s.store_id]));
  const mine = (p: { store_id: number | null; staff_id: number }) => !storeId || p.store_id === storeId || (p.store_id === null && home.get(p.staff_id) === storeId);
  const ps = punches.filter(mine);
  const name = new Map(staff.map((s) => [s.id, s.name]));
  return findAnomalies({
    punches: ps.filter((p) => p.work_date >= from), history: ps.filter((p) => p.work_date < from), shifts, from, to, today: jstParts().date,
  }).map((f) => ({ ...f, name: name.get(f.staffId) ?? '' }));
}
