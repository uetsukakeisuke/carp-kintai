'use client';
import type { PunchKind } from '@/lib/calc';
import { PUNCH_LABEL } from './PunchLog';

export function PunchButtons({ allowed, reClockIn, breaks, disabled, onPunch }: { breaks: boolean; allowed: PunchKind[]; reClockIn: boolean; disabled?: boolean; onPunch: (k: PunchKind) => void }) {
  // 休憩を自動で引く日は、出勤と退勤だけ
  const kinds: PunchKind[] = breaks ? ['in', 'break_start', 'break_end', 'out'] : allowed.includes('break_end') ? ['in', 'break_end', 'out'] : ['in', 'out'];
  return (
    <div className="pbtns">
      {kinds.map((k) => (
        <button key={k} type="button" className={`pbtn p-${k}`} disabled={disabled || !allowed.includes(k)} onClick={() => onPunch(k)}>
          <b>{k === 'in' && reClockIn ? 'もう一度出勤' : PUNCH_LABEL[k]}</b>
          {k === 'in' && reClockIn && <small>間違えて退勤したとき</small>}
        </button>
      ))}
    </div>
  );
}
