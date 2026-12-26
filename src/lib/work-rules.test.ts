import { describe, expect, it } from 'vitest';
import { workAlert, continuousMin } from './work-rules';

describe('連続勤務の決まり', () => {
  it('休憩なしで6時間を超えたら休憩のお知らせ、8時間で自動退勤', () => {
    const p = [{ kind: 'in' as const, minute: 540 }];
    expect(workAlert(p, 540 + 359)).toEqual({ kind: 'none' });
    expect(workAlert(p, 540 + 360)).toEqual({ kind: 'break', min: 360, since: 540, outAt: 1020 });
    expect(workAlert(p, 540 + 480)).toEqual({ kind: 'auto_out', at: 1020 });
    expect(workAlert(p, 540 + 600)).toEqual({ kind: 'auto_out', at: 1020 }); // 遅れて気づいても8時間ちょうどで退勤
  });
  it('休憩を取ったら、休憩明けから数え直す', () => {
    const p = [{ kind: 'in' as const, minute: 540 }, { kind: 'break_start' as const, minute: 780 }, { kind: 'break_end' as const, minute: 825 }];
    expect(continuousMin(p, 1200)).toBe(375);
    expect(workAlert(p, 1200).kind).toBe('break');
  });
  it('休憩中・退勤後・出勤前は何もしない', () => {
    expect(workAlert([{ kind: 'in', minute: 0 }, { kind: 'break_start', minute: 100 }], 2000).kind).toBe('none');
    expect(workAlert([{ kind: 'in', minute: 0 }, { kind: 'out', minute: 100 }], 2000).kind).toBe('none');
    expect(workAlert([], 2000).kind).toBe('none');
  });
  it('日付をまたぐ勤務（22:00〜）も数える', () => {
    expect(workAlert([{ kind: 'in', minute: 1320 }], 1320 + 480)).toEqual({ kind: 'auto_out', at: 1800 });
  });
});
