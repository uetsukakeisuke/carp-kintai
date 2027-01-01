// 勤怠の自動チェック：打刻の押し忘れや不自然な勤怠を、決まったルールと「その人のいつもの時間」から見つける。
// 人の目で見ていたものを機械で拾い、確認が必要なものだけを出す（給与計算の前に見る）。
import { summarizeDay, autoBreakDay, NIGHT_PAY_FROM, type PunchKind } from './calc';
import { isProvisionalOut } from './work-rules';
import { needsFaceReview, faceEventText } from './punch-face-detail';

/** 8時間を超えた勤務の警告は、この日から（アプリで打刻を始めた日） */
export const OVER8_FROM = '2026-12-17';

export type Level = 'bad' | 'warn' | 'info';
export type Finding = { staffId: number; date: string; level: Level; code: string; text: string };
type P = { staff_id: number; work_date: string; kind: PunchKind; minute: number; via?: string; original_minute?: number | null; correction_reason?: string | null; face?: string | null };
type S = { staff_id: number; work_date: string; start_min: number; end_min: number };

const hm = (m: number) => `${Math.floor(m / 60)}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`;
const h = (m: number) => `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}`;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

export const CODE_LABEL: Record<string, string> = {
  missing: '退勤の押し忘れ', open_break: '休憩の戻り忘れ', over8: '8時間超', break_short: '休憩が足りない', short: '短すぎる勤務',
  long: '長すぎる勤務', late_night: '深夜・早朝の打刻', no_shift: 'シフトなしで勤務', absent: 'シフトあり・打刻なし',
  far_in: 'シフトと大きくずれた出勤', far_out: 'シフトと大きくずれた退勤', double: '同じ打刻が続けて', auto: '仮退勤・実績未確認',
  face: '顔照合の要確認', unusual: 'いつもと違う時間',
};

/**
 * @param punches 対象期間の打刻（＋「いつもの時間」を知るための前の期間の打刻があれば history に）
 * @param shifts 対象期間の公開済みシフト
 * @param today 今日（今日の分は、まだ勤務中かもしれないので退勤なしなどは出さない）
 */
export function findAnomalies(opts: { punches: P[]; shifts: S[]; history?: P[]; from: string; to: string; today: string }): Finding[] {
  const { punches, shifts, from, to, today } = opts;
  const out: Finding[] = [];
  const add = (staffId: number, date: string, level: Level, code: string, text: string) => out.push({ staffId, date, level, code, text });

  // その人の「いつもの出勤時刻」（前の期間＋対象期間の、各日の最初の出勤）
  const usual = new Map<number, number | null>();
  const firstIns = new Map<number, number[]>();
  const seen = new Set<string>();
  for (const p of [...(opts.history ?? []), ...punches].sort((a, b) => a.work_date.localeCompare(b.work_date) || a.minute - b.minute)) {
    if (p.kind !== 'in') continue;
    const k = `${p.staff_id}|${p.work_date}`;
    if (seen.has(k)) continue;
    seen.add(k);
    (firstIns.get(p.staff_id) ?? firstIns.set(p.staff_id, []).get(p.staff_id)!).push(p.minute);
  }
  for (const [id, xs] of firstIns) usual.set(id, xs.length >= 6 ? median(xs) : null);

  const days = new Map<string, P[]>();
  for (const p of punches) {
    if (p.work_date < from || p.work_date > to) continue;
    const k = `${p.staff_id}|${p.work_date}`;
    (days.get(k) ?? days.set(k, []).get(k)!).push(p);
  }
  // シフトあり・打刻なし
  for (const s of shifts) {
    if (s.work_date < from || s.work_date > to || s.work_date >= today) continue;
    if (!days.has(`${s.staff_id}|${s.work_date}`)) add(s.staff_id, s.work_date, 'warn', 'absent', `シフト ${hm(s.start_min)}〜${hm(s.end_min)} があるのに打刻がありません（休み・打刻忘れ？）`);
  }
  for (const [k, ps] of days) {
    const [sid, date] = [Number(k.split('|')[0]), k.split('|')[1]];
    const past = date < today;
    const list = [...ps].sort((a, b) => a.minute - b.minute);
    const sh = shifts.find((x) => x.staff_id === sid && x.work_date === date);
    const sum = summarizeDay(list, { date, isPast: past, plan: sh ? { start: sh.start_min, end: sh.end_min } : null });
    const span = sum.firstIn !== null ? (sum.lastOut ?? list[list.length - 1].minute) - sum.firstIn : 0;

    if (past && sum.state === 'missing') add(sid, date, 'bad', 'missing', `出勤 ${hm(sum.firstIn!)} のあと退勤の打刻がありません`);
    if (past && !autoBreakDay(date) && list[list.length - 1]?.kind === 'break_start') add(sid, date, 'bad', 'open_break', `休憩開始 ${hm(list[list.length - 1].minute)} のあと、休憩終了も退勤もありません`);
    if (!sum.firstIn && list.length) add(sid, date, 'bad', 'missing', '出勤の打刻がありません（退勤・休憩だけ）');
    if (date >= OVER8_FROM && sum.workMin > 480) add(sid, date, 'warn', 'over8', `実働 ${h(sum.workMin)}（8時間を超えた分は残業）`);
    if (sum.complete && !sum.breakAuto && sum.workMin > 480 && sum.breakMin < 60) add(sid, date, 'warn', 'break_short', `実働 ${h(sum.workMin)} で休憩 ${sum.breakMin}分（8時間を超えるときは60分以上必要）`);
    else if (sum.complete && !sum.breakAuto && sum.workMin > 360 && sum.breakMin < 45) add(sid, date, 'warn', 'break_short', `実働 ${h(sum.workMin)} で休憩 ${sum.breakMin}分（6時間を超えるときは45分以上必要）`);
    if (sum.complete && sum.workMin < 15) add(sid, date, 'warn', 'short', `実働 ${sum.workMin}分しかありません（間違えて押した？）`);
    if (sum.firstIn !== null && span > 13 * 60) add(sid, date, 'bad', 'long', `出勤から ${h(span)} たっています（退勤の押し忘れ？）`);
    if (sum.nightMin > 0) add(sid,date,'warn','late_night',`深夜勤務 ${h(sum.nightMin)}${sum.nightEstimated?'（休憩の時間帯未確認・上限の仮計算）':''}：原則避け、実績と深夜手当を給与確定前に確認してください${date<NIGHT_PAY_FROM?'（旧月の報告は自動変更しません）':''}`);
    else if (list.some((p) => p.minute < 6 * 60 || p.minute >= 22 * 60)) add(sid, date, 'info', 'late_night', `${list.filter((p) => p.minute < 360 || p.minute >= 1320).map((p) => hm(p.minute)).join('・')} の打刻があります`);
    if (!sh && sum.firstIn !== null) add(sid, date, 'info', 'no_shift', 'シフトがない日に勤務しています（代わり・追加なら問題なし）');
    if (sh && sum.firstIn !== null && Math.abs(sum.firstIn - sh.start_min) >= 90) add(sid, date, 'warn', 'far_in', `シフト ${hm(sh.start_min)} に対して出勤 ${hm(sum.firstIn)}`);
    if (sh && sum.lastOut !== null && sum.lastOut - sh.end_min >= 90) add(sid, date, 'warn', 'far_out', `シフト終わり ${hm(sh.end_min)} に対して退勤 ${hm(sum.lastOut)}`);
    for (let i = 1; i < list.length; i++) {
      if (list[i].kind === list[i - 1].kind && list[i].minute - list[i - 1].minute <= 3) { add(sid, date, 'info', 'double', `同じ打刻（${hm(list[i].minute)}）が続けて押されています`); break; }
    }
    if (list.some(isProvisionalOut)) add(sid, date, 'bad', 'auto', `仮退勤 ${list.filter(isProvisionalOut).map(p => hm(p.minute)).join('・')}：実際の退勤時刻・休憩を本人に確認し、給与計算前に修正・確認してください`);
    const faceChecks=list.filter(p=>needsFaceReview(p.face));
    if(faceChecks.length) add(sid,date,'info','face',faceChecks.map(faceEventText).join('・'));
    const u = usual.get(sid);
    if (u != null && sum.firstIn !== null && !sh && Math.abs(sum.firstIn - u) >= 180) add(sid, date, 'info', 'unusual', `いつもは ${hm(u)} ごろ出勤の人が ${hm(sum.firstIn)} に出勤`);
  }
  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || a.date.localeCompare(b.date) || a.staffId - b.staffId);
}
