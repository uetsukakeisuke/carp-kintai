// 連続勤務の決まり（画面とサーバーの両方で使う）
// 休憩なしで6時間を超えたら「休憩を取ってください」、8時間に達したら自動で退勤にする。
import { autoBreakDay, enteredBreak, openBreak, shownPunches, type Punch } from './calc';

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
