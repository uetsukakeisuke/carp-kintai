import { describe, expect, it } from 'vitest';
import { validateBulkShift } from './shift-bulk';
const valid = { storeId: 1, staffId: 2, dates: ['2027-01-04', '2027-01-02'], start: 600, end: 1020 };
describe('一括シフト追加の検証', () => {
  it('同じ月の2日を日付順にそろえる', () => expect(validateBulkShift(valid)?.dates).toEqual(['2027-01-02','2027-01-04']));
  it.each([
    { dates: [] }, { dates: ['2027-01-01'] }, { dates: ['2027-01-01','2027-01-01'] },
    { dates: ['2027-01-01','2027-02-01'] }, { dates: ['2027-02-30','2027-02-01'] },
    { dates: ['2027-01-01','2027-01-32'] }, { dates: ['0000-01-01','0000-01-02'] },
    { dates: ['2027-01-01',7] }, { dates: null }, { storeId: -1 }, { staffId: 0 },
    { storeId: '1' }, { start: 1020 }, { end: 1801 }, { start: -1 }, { end: 600.5 },
  ])('不正入力を拒否: %j', patch => expect(validateBulkShift({ ...valid, ...patch })).toBeNull());
  it('うるう日を受け付ける', () => expect(validateBulkShift({ ...valid, dates: ['2028-02-28','2028-02-29'] })).not.toBeNull());
});
