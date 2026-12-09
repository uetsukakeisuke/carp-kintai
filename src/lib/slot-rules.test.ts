import { describe, expect, it } from 'vitest';
import { checkMove, inSlot, laterOnly, subtract, canSelfEdit, deadlineText, type Slot } from './slot-rules';

const D = '2026-12-10';
const AM: Slot = { id: 1, work_date: D, start_min: 540, end_min: 720, capacity: 2, label: '出荷' }; // 9:00〜12:00
const PM: Slot = { id: 2, work_date: D, start_min: 780, end_min: 1080, capacity: 3, label: '出荷' }; // 13:00〜18:00
const r = (start: number, end: number) => ({ start, end });

describe('枠の人数に入るか', () => {
  it('1時間以上重なれば入る', () => {
    expect(inSlot(r(540, 1080), AM)).toBe(true);
    expect(inSlot(r(540, 1080), PM)).toBe(true);
    expect(inSlot(r(540, 810), PM)).toBe(false); // 30分だけ
    expect(inSlot(r(540, 840), PM)).toBe(true);
    expect(inSlot({ start: 540, end: 1080, parts: [[540, 720], [960, 1080]] }, PM)).toBe(true);
    expect(inSlot({ start: 540, end: 1020, parts: [[540, 720], [990, 1020]] }, PM)).toBe(false);
  });
  it('引き算', () => {
    expect(subtract([[540, 1080]], [[600, 720]])).toEqual([[540, 600], [720, 1080]]);
    expect(subtract([[780, 1080]], [[540, 1080]])).toEqual([]);
  });
});

describe('入る・変える・やめる', () => {
  it('空きがあれば入れる。満員なら入れない', () => {
    expect(checkMove(null, r(780, 1080), [AM, PM], [r(780, 1080), r(780, 1080)]).ok).toBe(true);
    const full = checkMove(null, r(780, 1080), [AM, PM], [r(780, 1080), r(780, 1080), r(600, 1080)]);
    expect(full.ok).toBe(false);
    if (!full.ok) expect(full.error).toContain('空きがありません');
  });
  it('枠と枠の間が1時間以内なら、またいで入れる（13:00〜18:00 → 9:00〜18:00）', () => {
    expect(checkMove(r(780, 1080), r(540, 1080), [AM, PM], [r(540, 720)]).ok).toBe(true);
    const far = { ...PM, start_min: 840 }; // 12:00〜14:00 の2時間あく
    expect(checkMove(r(840, 1080), r(540, 1080), [AM, far], []).ok).toBe(false);
  });
  it('枠の外・枠のない日は入れない', () => {
    const out = checkMove(null, r(1020, 1200), [AM, PM], []); // 18:00 より後は枠の外
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toContain('枠の外');
    expect(checkMove(null, r(780, 1080), [], []).ok).toBe(false);
  });
  it('午前 → 午後に移す：午後に空きがあればよく、午前に空きが出る', () => {
    const m = checkMove(r(540, 720), r(780, 1080), [AM, PM], [r(540, 720), r(780, 1080)]);
    expect(m).toEqual({ ok: true, freed: [{ slot: AM, open: 1 }] });
  });
  it('すでに入っている枠は、満員でもそのまま（終わりを延ばすだけ）', () => {
    const others = [r(780, 1080), r(780, 1080)];
    expect(checkMove(r(780, 1020), r(780, 1080), [PM], others).ok).toBe(true);
  });
  it('終わりを早めると、抜けた午後の枠に空きが出る', () => {
    const m = checkMove(r(540, 1080), r(540, 720), [AM, PM], [r(780, 1080)]);
    expect(m.ok && m.freed.map((x) => x.slot.id)).toEqual([2]);
  });
  it('やめると、抜けた枠すべてに空きが出る', () => {
    const m = checkMove(r(540, 1080), null, [AM, PM], [r(540, 720)]);
    expect(m.ok && m.freed.map((x) => [x.slot.id, x.open])).toEqual([[1, 1], [2, 3]]);
  });
  it('枠のない日でも、やめる・短くするのはよい', () => {
    expect(checkMove(r(540, 1080), null, [], []).ok).toBe(true);
    expect(checkMove(r(540, 1080), r(780, 1080), [], []).ok).toBe(true);
  });
});

describe('時間の変更：始まりも終わりも前後どちらにも', () => {
  it('同じ時間でなければよい', () => {
    expect(laterOnly(r(540, 900), r(780, 1080))).toBeNull();
    expect(laterOnly(r(540, 1080), r(780, 1080))).toBeNull();
    expect(laterOnly(r(780, 1080), r(540, 1080))).toBeNull(); // 始まりを早めるのはよい
    expect(laterOnly(r(780, 1080), r(540, 900))).toBeNull();
    expect(laterOnly(r(540, 1080), r(540, 900))).toBeNull(); // 終わりを早めるのもよい
    expect(laterOnly(r(540, 900), r(540, 900))).toContain('同じ');
  });
});

describe('自分で変えられるのは開始の12時間前まで', () => {
  const at = (iso: string) => Date.parse(iso);
  it('12/10 9:00 開始なら 12/9 21:00 まで', () => {
    expect(deadlineText('2026-12-10', 540)).toBe('12/9 21:00');
    expect(canSelfEdit('2026-12-10', 540, at('2026-12-09T20:59:00+09:00'))).toBe(true);
    expect(canSelfEdit('2026-12-10', 540, at('2026-12-09T21:00:00+09:00'))).toBe(false);
  });
  it('夜のシフトは当日の朝まで変えられる（18:00 開始 → 当日 6:00 まで）', () => {
    expect(canSelfEdit('2026-12-10', 1080, at('2026-12-10T05:59:00+09:00'))).toBe(true);
    expect(canSelfEdit('2026-12-10', 1080, at('2026-12-10T06:01:00+09:00'))).toBe(false);
  });
  it('日付をまたぐ時刻（25:00）も数える', () => {
    expect(deadlineText('2026-12-10', 1500)).toBe('12/10 13:00');
  });
});

import { assignSlots } from './slot-rules';
describe('同じ時間の枠が2つ', () => {
  const A: Slot = { id: 11, work_date: '2027-01-05', start_min: 780, end_min: 1080, capacity: 1, label: '出荷' };
  const B: Slot = { id: 12, work_date: '2027-01-05', start_min: 780, end_min: 1080, capacity: 1, label: '出荷' };
  const AM: Slot = { id: 13, work_date: '2027-01-05', start_min: 540, end_min: 720, capacity: 1, label: '入荷' };
  const rr = (s: number, e: number) => ({ start: s, end: e });
  it('1人は片方の枠にだけ数える', () => {
    const a = assignSlots([A, B], [rr(780, 1080)]);
    expect(a.count).toEqual({ 11: 1, 12: 0 });
    expect(a.of[0]).toEqual([11]);
  });
  it('2人目はもう片方へ', () => {
    expect(assignSlots([A, B], [rr(780, 1080), rr(780, 1080)]).count).toEqual({ 11: 1, 12: 1 });
  });
  it('押した枠を優先', () => {
    expect(assignSlots([A, B], [{ ...rr(780, 1080), prefer: 12 }]).of[0]).toEqual([12]);
  });
  it('時間の重ならない枠なら、通しの人は両方に数える', () => {
    expect(assignSlots([AM, A, B], [rr(540, 1080)]).of[0].sort()).toEqual([11, 13]);
  });
  it('2枠とも埋まっていたら3人目は入れない／1人目がやめると空きが出る', () => {
    expect(checkMove(null, rr(780, 1080), [A, B], [rr(780, 1080)]).ok).toBe(true);
    expect(checkMove(null, rr(780, 1080), [A, B], [rr(780, 1080), rr(780, 1080)]).ok).toBe(false);
    const m = checkMove(rr(780, 1080), null, [A, B], [rr(780, 1080)]);
    expect(m.ok && m.freed.length).toBe(1);
  });
});
