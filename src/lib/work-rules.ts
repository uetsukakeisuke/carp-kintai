// 連続勤務の決まり（画面とサーバーの両方で使う）
// 休憩なしで6時間を超えたら「休憩を取ってください」、8時間に達したら自動で退勤にする。
import { autoBreakDay, enteredBreak, openBreak, shownPunches, summarizeDay, nextKinds, type Punch } from './calc';

export const BREAK_ALERT_MIN = 6 * 60;
export const AUTO_OUT_MIN = 8 * 60;
/** 休憩を自動で引く日は、出勤から9時間（休憩1時間を引いて実働8時間）で自動退勤 */
export const AUTO_OUT_SPAN = 9 * 60;
export const AUTO_OUT_REASON_B = '出勤から9時間（実働8時間）で自動退勤';
export const AUTO_OUT_REASON = '連続8時間の勤務で自動退勤';

/** いま続いている勤務の始まり（出勤、または休憩明け）。勤務中でなければ null */
export function continuousStart(punches: Punch[]): number | null {
  const last = punches[punches.length - 1];
  if (!last || (last.kind !== 'in' && last.kind !== 'break_end')) return null;
  return last.minute;
}
/** 休憩なしで何分続けて働いているか（勤務中でなければ null） */
export function continuousMin(punches: Punch[], nowMinute: number): number | null {
  const s = continuousStart(punches);
  return s === null ? null : Math.max(0, nowMinute - s);
}
export type WorkAlert = { kind: 'none' } | { kind: 'break'; min: number; since: number; outAt: number } | { kind: 'auto_out'; at: number };
export function workAlert(punches: Punch[], nowMinute: number, date?: string): WorkAlert {
  const auto = autoBreakDay(date);
  if (auto && openBreak(punches, date!)) return { kind: 'none' }; // 休憩中
  const s = continuousStart(auto ? shownPunches(punches, date!) : punches);
  const limit = auto ? AUTO_OUT_SPAN : AUTO_OUT_MIN;
  if (s === null) return { kind: 'none' };
  const min = nowMinute - s;
  if (min >= limit) return { kind: 'auto_out', at: s + limit };
  if (auto && (enteredBreak(punches) ?? 0) >= 45) return { kind: 'none' }; // もう休憩を取っている
  if (min >= BREAK_ALERT_MIN) return { kind: 'break', min, since: s, outAt: s + limit };
  return { kind: 'none' };
}

/** 未確認の自動退勤は実際の退勤の証拠ではない。本人の申請・管理者の修正でのみ確認済みにする。 */
export function isProvisionalOut(p: Punch & { via?: string | null; original_minute?: number | null }): boolean {
  return p.kind === 'out' && p.via === 'auto' && p.original_minute == null;
}
export const DAY_NOTICE_MIN = 240;
export const DAY_WARNING_MIN = 360;
export type DayLimit = { kind: 'none' | 'notice' | 'warning' | 'stop'; workMin: number; estimated: boolean };

/** 勤務上限の警告専用。給与の計算・打刻の変更・拒否はしない。
 * 自動控除された休憩は実際に取った証拠ではないため、未確認の場合は休憩を引かない
 * 保守的な上限値で警告する。退勤後の空き時間と明示された休憩は勤務に数えない。
 */
export function dailyLimit(punches: Punch[], nowMinute: number, date?: string): DayLimit {
  const list = [...punches].sort((a, b) => a.minute - b.minute);
  const sum = summarizeDay(list, { now: nowMinute, date });
  // 自動休憩を使う日でも、未確認の休憩を作業終了警告から引かない。
  // 休憩開始のままの人は勤務を再開するまで警告しない（サーバーは実績を変更しない）。
  const estimate = autoBreakDay(date) && sum.breakAuto && sum.breakMin > 0;
  const workMin = sum.workMin + (estimate ? sum.breakMin : 0);
  const active = sum.state === 'working';
  return { workMin, estimated: estimate, kind: !active ? 'none' : workMin >= 480 ? 'stop' : workMin >= DAY_WARNING_MIN ? 'warning' : workMin >= DAY_NOTICE_MIN ? 'notice' : 'none' };
}

/** 仮退勤の直後は、本人が実際の退勤を今打刻できるようにする。 */
export function allowedActualPunches(punches: (Punch & { via?: string | null; original_minute?: number | null })[], date: string) {
  const last = punches.at(-1);
  const next = nextKinds(punches, date);
  return last && isProvisionalOut(last) ? [...next, 'out' as const] : next;
}
