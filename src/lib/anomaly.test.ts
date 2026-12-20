import { describe, it, expect } from 'vitest';
import { findAnomalies } from './anomaly';

const P = (staff_id: number, work_date: string, kind: 'in' | 'out' | 'break_start' | 'break_end', minute: number, extra = {}) => ({ staff_id, work_date, kind, minute, ...extra });
const run = (punches: ReturnType<typeof P>[], shifts: { staff_id: number; work_date: string; start_min: number; end_min: number }[] = []) =>
  findAnomalies({ punches, shifts, from: '2026-12-01', to: '2026-12-31', today: '2026-12-25' });
const codes = (xs: { code: string }[]) => xs.map((x) => x.code).sort();

describe('勤怠の自動チェック', () => {
  it('普通の日は何も出ない', () => {
    expect(run([P(1, '2026-12-18', 'in', 540), P(1, '2026-12-18', 'break_start', 720), P(1, '2026-12-18', 'break_end', 765), P(1, '2026-12-18', 'out', 1065)], [{ staff_id: 1, work_date: '2026-12-18', start_min: 540, end_min: 1065 }])).toEqual([]);
  });
  it('退勤の押し忘れ・長すぎる勤務', () => {
    expect(codes(run([P(1, '2026-12-18', 'in', 540)], [{ staff_id: 1, work_date: '2026-12-18', start_min: 540, end_min: 1080 }]))).toEqual(['missing']);
  });
  it('8時間超は 12/17 から。休憩不足も', () => {
    const day = (d: string) => [P(1, d, 'in', 540), P(1, d, 'break_start', 720), P(1, d, 'break_end', 750), P(1, d, 'out', 1110)];
    const sh = (d: string) => ({ staff_id: 1, work_date: d, start_min: 540, end_min: 1110 });
    expect(codes(run(day('2026-12-16'), [sh('2026-12-16')]))).toEqual(['break_short']);
    expect(codes(run(day('2026-12-17'), [sh('2026-12-17')]))).toEqual(['break_short', 'over8']);
  });
  it('シフトあり・打刻なし、シフトなしで勤務、連打、深夜', () => {
    const r = run([P(2, '2026-12-19', 'in', 600), P(2, '2026-12-19', 'in', 601), P(2, '2026-12-19', 'out', 1340)], [{ staff_id: 3, work_date: '2026-12-19', start_min: 540, end_min: 900 }]);
    expect(codes(r)).toEqual(['absent', 'break_short', 'double', 'late_night', 'no_shift', 'over8']);
  });
  it('今日の分は退勤なしを出さない', () => {
    expect(run([P(1, '2026-12-25', 'in', 540)], [{ staff_id: 1, work_date: '2026-12-25', start_min: 540, end_min: 1080 }])).toEqual([]);
  });
});
