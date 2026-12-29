import 'server-only';
import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import { sql, audit } from './db';
import { LOCK, punchesBetween } from './data';
import { summarizeDay, autoBreakDay, enteredBreak } from './calc';
import { isProvisionalOut } from './work-rules';

export type DayReport = {
  staff_id: number; work_date: string; punch_snapshot: string; actual_min: number;
  actual_break_min:number; work_details:string; reason: string; status: 'submitted' | 'reviewed'; submitted_at: Date;
  reviewed_by: number | null; reviewed_at: Date | null; review_note: string | null;
};
type PunchSnapshot = { id?: number; minute: number; kind: string; via?: string | null; original_minute?: number | null };
export function snapshotOf(ps: PunchSnapshot[]) {
  return createHash('sha256').update(JSON.stringify(ps.map(p => [Number(p.id ?? 0),p.kind,p.minute,p.via ?? null,p.original_minute ?? null]))).digest('hex');
}
export async function reportsReady() {
  try {
    const [r] = await sql<{ ready: boolean }[]>`select to_regclass('workday_reports') is not null as ready`;
    return !!r?.ready;
  } catch { return false; }
}
export async function dayReports(from: string, to: string, staffId?: number) {
  if (!await reportsReady()) return null;
  try { return await sql<DayReport[]>`select * from workday_reports where work_date between ${from} and ${to} and (${staffId ?? null}::int is null or staff_id = ${staffId ?? null}) order by work_date, submitted_at desc`; } catch { return null; }
}
export async function submitDayReport(staffId: number, date: string, snapshot: string, reason: string, workDetails:string) {
  if (!await reportsReady()) return '報告書の保存準備が未完了です。管理者へ連絡してください。';
  const r = await sql.begin(async tx => {
    await tx`select pg_advisory_xact_lock(${LOCK.punch}, ${staffId})`;
    const ps = await punchesBetween(date,date,staffId,tx as unknown as postgres.Sql);
    const sum = summarizeDay(ps,{date,isPast:true});
    if (snapshot !== snapshotOf(ps)) return '打刻が変更されました。画面を更新し、実際の勤務を確認してください。';
    if (!sum.complete || ps.some(isProvisionalOut)) return '先に実際の退勤時刻を確認・修正してください。';
    if (autoBreakDay(date) && enteredBreak(ps) === null) return '先に実際の休憩時間を確認・修正申請してください。';
    if (sum.workMin <= 480) return '実働8時間超の勤務報告は不要です。';
    const [report] = await tx<DayReport[]>`insert into workday_reports(staff_id,work_date,punch_snapshot,actual_min,actual_break_min,work_details,reason)
      values(${staffId},${date},${snapshot},${sum.workMin},${sum.breakMin},${workDetails},${reason})
      on conflict(staff_id,work_date,punch_snapshot) do nothing returning *`;
    return report ? null : 'この打刻の報告書は既に提出されています。';
  });
  if (!r) await audit(staffId,'workday_report_submitted',{date,snapshot});
  return r;
}
export async function reviewDayReport(actor: number, staffId: number, date: string, snapshot: string, note: string) {
  if (!await reportsReady()) return '報告書の保存準備が未完了です。';
  const r = await sql.begin(async tx => {
    await tx`select pg_advisory_xact_lock(${LOCK.punch},${staffId})`;
    const ps = await punchesBetween(date,date,staffId,tx as unknown as postgres.Sql);
    if (snapshot !== snapshotOf(ps)) return '打刻が変更されています。最新の報告書を確認してください。';
    const [row] = await tx<DayReport[]>`update workday_reports set status='reviewed', reviewed_by=${actor}, reviewed_at=now(), review_note=${note}
      where staff_id=${staffId} and work_date=${date} and punch_snapshot=${snapshot} and status='submitted' returning *`;
    return row ? null : '未確認の報告書がありません。';
  });
  if (!r) await audit(actor,'workday_report_reviewed',{staffId,date,snapshot});
  return r;
}
