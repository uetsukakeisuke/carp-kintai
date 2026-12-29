import { describe, expect, it } from 'vitest';
import { groupByKey, firstByKey, staffDateKey } from './attendance-index';

describe('勤怠表の索引は既存のfilter/findと等価', () => {
  const rows = [
    { staff_id: 1, work_date: '2026-12-01', minute: 540 },
    { staff_id: 2, work_date: '2026-12-01', minute: 600 },
    { staff_id: 1, work_date: '2026-12-01', minute: 720 },
    { staff_id: 1, work_date: '2026-12-02', minute: 550 },
  ];
  const key = (r: typeof rows[number]) => staffDateKey(r.staff_id, r.work_date);
  it('同じスタッフ・日付のみを元の順番で返す', () => {
    const m = groupByKey(rows, key);
    for (const id of [1,2,3]) for (const date of ['2026-12-01','2026-12-02','2026-12-03']) {
      const k = staffDateKey(id,date);
      expect(m.get(k) ?? []).toEqual(rows.filter(r => key(r) === k));
    }
  });
  it('重複候補は元のfindと同じ最初の値を選ぶ', () => {
    const m = firstByKey(rows, key);
    for (const r of rows) expect(m.get(key(r))).toBe(rows.find(x => key(x) === key(r)));
    expect(m.get(staffDateKey(9,'2026-12-01'))).toBeUndefined();
  });
  it('空配列や架空の別日を混ぜない', () => {
    expect(groupByKey([], key).size).toBe(0);
    expect(firstByKey([], key).size).toBe(0);
    expect(staffDateKey(1,'2026-12-11')).not.toBe(staffDateKey(11,'2026-12-01'));
  });
});
