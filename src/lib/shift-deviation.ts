import { autoBreakDay, enteredBreak, overlap, summarizeDay, type Punch } from './calc';
import { mergeParts, partsOf, type Part } from './shift-parts';
import { isProvisionalOut } from './work-rules';

export type ShiftPlan = { start: number; end: number; parts?: Part[] | null };
export type WorkPunch = Punch & { via?: string | null; original_minute?: number | null };
export type ShiftDeviation = {
  actualMin: number; insideMin: number; outsideMin: number; uncertain: boolean;
  planned: boolean; reason: 'none' | 'no_shift' | 'outside';
  report: 'none' | 'possible' | 'required'; provisional: boolean;
};
export function shiftDeviation(punches: WorkPunch[], date: string, plan: ShiftPlan | null, now?: number): ShiftDeviation {
  const sorted = [...punches].sort((a, b) => a.minute - b.minute);
  const summary = summarizeDay(sorted, { date, now: now ?? null, isPast: now === undefined });
  const planned = plan !== null;
  const parts = plan ? mergeParts(partsOf(plan)) : [];
  // Explicit historical break timestamps are precise; new-model break entries
  // store only a duration (synthetic midpoint), so allocation to inside/outside
  // can only be a reference in the new model.
  let insideSpan = 0, outsideSpan = 0;
  for (const seg of summary.segments) {
    const length = seg.end - seg.start;
    const inside = parts.reduce((n, [a,b]) => n + overlap(seg.start,seg.end,a,b), 0);
    const pauseInside = seg.breaks.reduce((n,[a,b]) => n + parts.reduce((x,[c,d]) => x+overlap(a,b,c,d),0),0);
    insideSpan += Math.max(0,inside-pauseInside);
    outsideSpan += Math.max(0,length-inside-seg.breakMin+pauseInside);
  }
  const liveOutside = now !== undefined && summary.state==='working' && !parts.some(([start,end])=>start<=now && now<end);
  const uncertainty = autoBreakDay(date) && summary.breakMin > 0;
  const actualMin = summary.workMin;
  // Preserve raw outside-span for warnings regardless of unconfirmed breaks.
  // For the reference display, allocate break deduction to the inside minutes
  // first; no claim is made that the calculated allocation reflects real work.
  const insideMin = Math.max(0,Math.min(actualMin,insideSpan - (autoBreakDay(date) ? summary.breakMin : 0)));
  const outsideMin = Math.max(0,actualMin-insideMin);
  const provisional = sorted.some(isProvisionalOut);
  const possibleMax = actualMin + (autoBreakDay(date) && enteredBreak(sorted) === null ? summary.breakMin : 0);
  return {
    actualMin, insideMin, outsideMin,
    uncertain: uncertainty || provisional || !summary.complete,
    planned, reason: outsideSpan > 0 || liveOutside ? (planned ? 'outside' : 'no_shift') : 'none',
    report: actualMin > 480 && !provisional ? 'required' : possibleMax > 480 || (actualMin > 480 && provisional) ? 'possible' : 'none',
    provisional,
  };
}
export function deviationText(x: ShiftDeviation) {
  return x.reason === 'no_shift' ? 'シフト未登録の勤務' : x.reason === 'outside' ? 'シフト外の勤務（要確認）' : '';
}
