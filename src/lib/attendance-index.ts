/** 1回だけ索引を作る。元データの順序・先頭優先を保ち、表の全件検索を減らす。 */
export const staffDateKey = (id: number, date: string) => `${id}|${date}`;
export function groupByKey<T, K>(rows: T[], key: (row: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row), values = map.get(k);
    if (values) values.push(row); else map.set(k, [row]);
  }
  return map;
}
export function firstByKey<T, K>(rows: T[], key: (row: T) => K): Map<K, T> {
  const map = new Map<K, T>();
  for (const row of rows) { const k = key(row); if (!map.has(k)) map.set(k, row); }
  return map;
}
