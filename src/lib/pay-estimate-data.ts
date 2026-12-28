import 'server-only';
import { sql } from './db';
import { punchesBetween, ratesFor, resolveWorkDay } from './data';
import { jstParts } from './time';
import { estimateMonth, type EstimateDay } from './pay-estimate';

export async function currentPayEstimate(staffId: number, now = new Date()) {
  const [staff] = await sql<{pay_type: string}[]>`select pay_type from staff where id = ${staffId} and active`;
  if (staff?.pay_type !== 'hourly') return null;
  const month = jstParts(now).date.slice(0,7);
  const active = await resolveWorkDay(staffId, now);
  const byDay = new Map<string, EstimateDay>();
  const [punches, rates] = await Promise.all([punchesBetween(month + '-01', jstParts(now).date, staffId), ratesFor([staffId])]);
  for (const p of punches) {
    if (p.staff_id !== staffId) continue;
    const d = byDay.get(p.work_date) ?? {date:p.work_date,punches:[]};
    d.punches.push({kind:p.kind,minute:p.minute}); byDay.set(d.date,d);
  }
  if (active.date.startsWith(month + '-')) byDay.set(active.date,{date:active.date,punches:active.punches});
  return estimateMonth(month,[...byDay.values()],rates.get(staffId) ?? [],active);
}
