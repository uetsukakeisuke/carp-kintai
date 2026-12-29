/** Batch edits are confined to one active staff member and one calendar month. */
export function validateBulkShift(input: { storeId: unknown; staffId: unknown; dates: unknown; start: unknown; end: unknown }) {
  const { storeId, staffId, dates, start, end } = input;
  if (typeof storeId !== 'number' || !Number.isSafeInteger(storeId) || storeId <= 0 ||
      typeof staffId !== 'number' || !Number.isSafeInteger(staffId) || staffId <= 0 ||
      typeof start !== 'number' || !Number.isInteger(start) || start < 0 ||
      typeof end !== 'number' || !Number.isInteger(end) || end > 1800 || end <= start ||
      !Array.isArray(dates) || dates.length < 2 || dates.length > 31)
    return null;
  if (!dates.every((d: unknown) => {
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    const dt = new Date(d + 'T00:00:00Z');
    return !Number.isNaN(dt.valueOf()) && dt.toISOString().slice(0, 10) === d && d.slice(0, 4) !== '0000';
  })) return null;
  const sorted = [...new Set<string>(dates)].sort();
  if (sorted.length !== dates.length || sorted[0].slice(0, 7) !== sorted[sorted.length - 1].slice(0, 7)) return null;
  return { storeId, staffId, dates: sorted, start, end };
}
export type BulkShift = NonNullable<ReturnType<typeof validateBulkShift>>;
