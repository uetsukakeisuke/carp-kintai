import type JSZip from 'jszip';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { claimSummary, type Claim } from './staff-expenses';
import { writeCells, type CellValue } from './xlsx';
import type { ReportRow } from './calc';

export type PayrollExpenseAllocation = ReturnType<typeof allocatePayrollExpenses>;

/** 同一スタッフの複数給与行には初回だけ。氏名は照合に使用しない。 */
export function allocatePayrollExpenses(rows: Pick<ReportRow, 'staffId'>[], month: string, claims: Claim[]) {
  const all = claims.filter(c => c.status === 'approved' && c.pay_month === month);
  const summary = claimSummary(all);
  const byStaff = new Map(summary.people.map(x => [x.staff_id, x.reimbursement]));
  const seen = new Set<number>();
  const amounts = rows.map(row => {
    if (seen.has(row.staffId)) return null;
    seen.add(row.staffId);
    return byStaff.get(row.staffId) ?? 0;
  });
  const unmatched = summary.people.filter(person => !seen.has(person.staff_id) && person.reimbursement > 0);
  const matchedTotal = amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  const unmatchedTotal = unmatched.reduce((sum, person) => sum + person.reimbursement, 0);
  if (matchedTotal + unmatchedTotal !== summary.reimbursement) throw new Error('スタッフ立替経費と給与一覧の照合に失敗しました。');
  return { amounts, matchedTotal, unmatchedTotal, unmatched, matchedStaff: seen };
}

const WS = 'xl/worksheets/sheet1.xml';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/** 既存給与欄の列を変更せず、右端ABだけ独立した精算確認欄として使用する。 */
export async function addPayrollExpenseColumn(zip: JSZip, allocation: PayrollExpenseAllocation, first: number, last: number) {
  const f = zip.file(WS);
  if (!f) throw new Error('給与報告ひな形がありません');
  const parser = new DOMParser(), serializer = new XMLSerializer();
  const doc = parser.parseFromString(await f.async('string'), 'application/xml');
  const cells = new Map(Array.from(doc.getElementsByTagNameNS(NS, 'c')).map(c => [c.getAttribute('r'), c]));
  const refs = ['AB16', 'AB17', 'AB18', 'AB54', 'AB55', ...Array.from({length: last-first+1}, (_, idx) => 'AB'+(first+idx))];
  // ひな形の訂正等でABが使われた場合は、既存データを上書きせず停止。
  for (const ref of refs) {
    const c = cells.get(ref);
    if (c && (c.getElementsByTagNameNS(NS, 'v').length || c.getElementsByTagNameNS(NS, 'f').length || c.getElementsByTagNameNS(NS, 'is').length))
      throw new Error('給与報告ひな形の立替精算欄が既に使用されています。');
  }
  const colN = (s: string) => [...s].reduce((n, ch) => n*26 + ch.charCodeAt(0)-64,0);
  for (const merged of Array.from(doc.getElementsByTagNameNS(NS,'mergeCell'))) {
    const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(merged.getAttribute('ref') ?? '');
    if (match && colN(match[1]) <= 28 && colN(match[3]) >= 28 &&
        refs.some(ref => Number(ref.slice(2)) >= Number(match[2]) && Number(ref.slice(2)) <= Number(match[4])))
      throw new Error('給与報告ひな形の立替精算欄が結合されています。');
  }
  const values: [string, CellValue][] = [
    ['AB16', '給与額とは別・再加算不要'],
    ['AB17', '立替精算合計'],
    ['AB18', '経費＋旅費（円）'],
    ['AB54', '給与一覧外（明細参照）'],
    ['AB55', allocation.unmatchedTotal],
    ...Array.from({length:last-first+1}, (_, idx): [string, CellValue] => ['AB'+(first+idx),allocation.amounts[idx] ?? null]),
  ];
  await writeCells(zip, WS, values);
  const styledDoc = parser.parseFromString(await zip.file(WS)!.async('string'), 'application/xml');
  const styled = new Map(Array.from(styledDoc.getElementsByTagNameNS(NS,'c')).map(c=>[c.getAttribute('r'),c]));
  const copyStyle = (to: string, from: string) => {
    const dst=styled.get(to), style=styled.get(from)?.getAttribute('s');
    if (dst && style) dst.setAttribute('s', style);
  };
  copyStyle('AB16','C16'); copyStyle('AB17','AA17'); copyStyle('AB18','AA18');
  for(let r=first;r<=last;r++)copyStyle('AB'+r,'W'+r);
  copyStyle('AB54','N17'); copyStyle('AB55','W19');
  const cols = Array.from(styledDoc.getElementsByTagNameNS(NS,'col'));
  const col = cols.find(c=> Number(c.getAttribute('min'))<=28 && Number(c.getAttribute('max'))>=28);
  if (!col || Number(col.getAttribute('max'))!==28) throw new Error('給与報告ひな形のAB列幅を確認してください。');
  if (Number(col.getAttribute('min'))<28) {
    const ab=col.cloneNode(true) as Element;
    col.setAttribute('max','27'); ab.setAttribute('min','28');
    ab.setAttribute('width','23'); ab.setAttribute('customWidth','1');
    col.parentNode!.insertBefore(ab,col.nextSibling);
  } else {
    col.setAttribute('width','23'); col.setAttribute('customWidth','1');
  }
  zip.file(WS, serializer.serializeToString(styledDoc));
}
