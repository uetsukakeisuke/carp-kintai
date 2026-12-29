'use client';
import { useMemo, useState } from 'react';
import Link from '@/components/IntentLink';
import { useRouter } from 'next/navigation';
import { useAttendanceBulk } from './useAttendanceBulk';
import faceStyles from '../FacePunchDetails.module.css';

export type Cell = {
  in: number | null; out: number | null; work: number; brk: number; state: string;
  plan: [number, number] | null; fixed?: boolean; auto?: boolean; req?: boolean; face?: boolean;
  faceDetails?: string[];
  issues?: string[]; // 自動チェックで見つかったもの（level:code:text）
};
export type GridDay = { d: string; n: number; wd: number; holiday: string | null; today: boolean; events: string[] };
export type GridRow = { id: number; name: string; cells: Record<string, Cell>; home: boolean; active: boolean };
type Mode = 'times' | 'hours' | 'plan';

const WD = ['日', '月', '火', '水', '木', '金', '土'];
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const hh = (m: number) => (m / 60).toFixed(2);
const shiftYm = (ym: string, d: number) => { const [y, m] = ym.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + d, 1)); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`; };

/** そのマスの状態（色分け用） */
function kindOf(c: Cell, d: string, today: string): string {
  if (!c.work && c.in === null) return c.plan ? (d < today ? 'absent' : 'planned') : '';
  if (c.state === 'missing') return 'missing';
  if (c.state === 'working' || c.state === 'break') return 'live';
  return 'done';
}

export function MonthGrid({ ym, stores, storeId, days, rows, today, blocked, bulkAllowed, nowMinute }: {
  ym: string; stores: { id: number; name: string }[]; storeId: number; days: GridDay[]; rows: GridRow[]; today: string; blocked:string[]; bulkAllowed:boolean; nowMinute:number;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('times');
  const [all, setAll] = useState(true);
  const [y, m] = ym.split('-').map(Number);
  const q = (o: { ym?: string; store?: number }) => `/manage/attendance/month?store=${o.store ?? storeId}&ym=${o.ym ?? ym}`;
  const shown = all ? rows : rows.filter((r) => Object.keys(r.cells).length > 0);
  const bulk=useAttendanceBulk({rows:shown,days,today,nowMinute,storeId,bulkAllowed,blocked});
  const hidden = rows.length - shown.length;

  // 行の合計（実働時間・勤務日数・シフトの日数）と、日の合計（人数・時間）
  const tot = useMemo(() => {
    const row = new Map<number, { min: number; days: number; plan: number }>();
    const day = new Map<string, { n: number; min: number }>();
    for (const r of rows) {
      let min = 0, n = 0, p = 0;
      for (const [d, c] of Object.entries(r.cells)) {
        if (c.plan) p++;
        if (c.in !== null) {
          n++; min += c.work;
          const x = day.get(d) ?? { n: 0, min: 0 }; x.n++; x.min += c.work; day.set(d, x);
        }
      }
      row.set(r.id, { min, days: n, plan: p });
    }
    return { row, day, min: [...row.values()].reduce((a, x) => a + x.min, 0) };
  }, [rows]);

  const csv = () => {
    const head = ['スタッフ', ...days.map((d) => `${m}/${d.n}(${WD[d.wd]})`), '実働(時間)', '勤務日数'];
    const lines = [head];
    for (const r of shown) {
      const t = tot.row.get(r.id)!;
      lines.push([r.name, ...days.map((d) => {
        const c = r.cells[d.d];
        if (!c) return '';
        if (mode === 'hours') return c.in !== null ? hh(c.work) : '';
        if (mode === 'plan') return c.plan ? `${hm(c.plan[0])}-${hm(c.plan[1])}` : '';
        return c.in !== null ? `${hm(c.in)}-${c.out !== null ? hm(c.out) : ''}` : '';
      }), hh(t.min), String(t.days)]);
    }
    const body = lines.map((l) => l.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + body], { type: 'text/csv' }));
    a.download = `勤怠実績_${stores.find((s) => s.id === storeId)?.name ?? ''}_${ym}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="amg">
      <div className="amg-bar">
        <div className="row amg-nav">
          <Link className="btn" href={q({ ym: shiftYm(ym, -1) })} aria-label="前の月">‹</Link>
          <b className="amg-ym">{y}年 {m}月</b>
          <Link className="btn" href={q({ ym: shiftYm(ym, 1) })} aria-label="次の月">›</Link>
          {ym !== today.slice(0, 7) && <Link className="btn ghost" href={q({ ym: today.slice(0, 7) })}>今月</Link>}
          {stores.length > 1 && (
            <select className="sel amg-store" value={storeId} aria-label="店舗" onChange={(e) => router.push(q({ store: Number(e.target.value) }))}>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
        </div>
        <div className="row amg-tools">
          <div className="seg" role="tablist" aria-label="マスに出すもの">
            {([['times', '出退勤時間'], ['hours', '勤務時間'], ['plan', 'シフト']] as const).map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>
            ))}
          </div>
          <button type="button" className="btn ghost" onClick={csv}>CSVダウンロード</button>
        </div>
      </div>

      {bulk.controls}
      <div className="amg-wrap">
        <table className="amg-tbl">
          <thead>
            <tr>
              <th className="amg-name amg-corner" rowSpan={2}>
                <span className="sub">{shown.length}人</span>
                {hidden > 0 || all ? <button type="button" className="btn ghost sm" onClick={() => { bulk.reset(); setAll(!all); }}>{all ? '勤務のある人だけ' : `全員（+${hidden}）`}</button> : null}
              </th>
              {days.map((d) => (
                <th key={d.d} className={`amg-dh${d.wd === 0 || d.holiday ? ' sun' : d.wd === 6 ? ' sat' : ''}${d.today ? ' today' : ''}`} title={d.holiday ?? undefined}>
                  <Link href={`/manage/attendance?store=${storeId}&d=${d.d}`} scroll={false}><b>{d.n}</b><small>({WD[d.wd]})</small></Link>
                </th>
              ))}
              <th className="amg-tot" rowSpan={2}>計</th>
            </tr>
            <tr>
              {days.map((d) => (
                <th key={d.d} className={`amg-ev${d.wd === 0 || d.holiday ? ' off' : d.wd === 6 ? ' off' : ''}`}>
                  {d.holiday && <span className="amg-hol">{d.holiday}</span>}
                  {d.events.slice(0, 2).map((t, i) => <span key={i} className="amg-evt" title={t}>{t}</span>)}
                  {d.events.length > 2 && <span className="amg-more">+{d.events.length - 2}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const t = tot.row.get(r.id)!;
              return (
                <tr key={r.id}>
                  <th className="amg-name" scope="row"><span>{r.name}</span>{!r.home && <small className="sub">応援</small>}{!r.active && <small className="sub">退職</small>}</th>
                  {days.map((d) => {
                    const c = r.cells[d.d];
                    const off = d.wd === 0 || d.wd === 6 || !!d.holiday;
                    if (!c) return <td key={d.d} {...bulk.cellProps(r,d)} className={`amg-c${off ? ' off' : ''}${d.today ? ' today' : ''}`}>{bulk.mode?bulk.button(r,d,null):<Link href={`/manage/attendance?store=${storeId}&d=${d.d}`} scroll={false} className="amg-in" aria-label={`${r.name} ${d.n}日 個別編集`}/> }</td>;
                    const k = kindOf(c, d.d, today);
                    const late = c.plan && c.in !== null && c.in > c.plan[0];
                    const early = c.plan && c.out !== null && c.out < c.plan[1] - 5;
                    const title = [
                      c.plan ? `シフト ${hm(c.plan[0])}〜${hm(c.plan[1])}` : 'シフトなし',
                      c.in !== null ? `打刻 ${hm(c.in)}〜${c.out !== null ? hm(c.out) : '（退勤なし）'}　実働 ${hh(c.work)}h　休憩 ${c.brk}分` : null,
                      c.fixed ? '修正した打刻あり' : null, c.auto ? '自動退勤' : null, c.req ? '修正の申請あり（未承認）' : null, c.face ? (c.faceDetails??['顔照合の要確認']).join('・') : null,
                      ...(c.issues ?? []).map((x) => `⚠ ${x.split(':').slice(2).join(':')}`),
                    ].filter(Boolean).join('\n');
                    const bad = c.issues?.some((x) => x.startsWith('bad:'));
                    const o8 = c.issues?.some((x) => x.includes(':over8:'));
                    return (
                      <td key={d.d} {...bulk.cellProps(r,d)} className={`amg-c k-${k}${off ? ' off' : ''}${d.today ? ' today' : ''}${c.fixed || c.auto ? ' fixed' : ''}${bad ? ' iss-bad' : ''}${c.face?' '+faceStyles.monthFaceCell:''}`} title={title}>
                        {bulk.mode?bulk.button(r,d,(mode === 'plan' ? (
                            c.plan ? <><span>{hm(c.plan[0])}</span><span>{hm(c.plan[1])}</span></> : <span className="sub">—</span>
                          ) : k === 'absent' ? <span className="amg-abs">欠勤?</span>
                            : k === 'planned' ? <><span className="amg-pl">{hm(c.plan![0])}</span><span className="amg-pl">{hm(c.plan![1])}</span></>
                            : mode === 'hours' ? <><b>{hh(c.work)}</b>{c.brk > 0 && <small>休{c.brk}</small>}</>
                            : <><span className={late ? 'amg-warn' : ''}>{hm(c.in!)}</span><span className={c.out === null ? 'amg-bad' : early ? 'amg-warn' : ''}>{c.out !== null ? hm(c.out) : k === 'live' ? '勤務中' : '退勤なし'}</span></>)):<Link href={`/manage/attendance?store=${storeId}&d=${d.d}`} scroll={false} className="amg-in">{mode === 'plan' ? (
                            c.plan ? <><span>{hm(c.plan[0])}</span><span>{hm(c.plan[1])}</span></> : <span className="sub">—</span>
                          ) : k === 'absent' ? <span className="amg-abs">欠勤?</span>
                            : k === 'planned' ? <><span className="amg-pl">{hm(c.plan![0])}</span><span className="amg-pl">{hm(c.plan![1])}</span></>
                            : mode === 'hours' ? <><b>{hh(c.work)}</b>{c.brk > 0 && <small>休{c.brk}</small>}</>
                            : <><span className={late ? 'amg-warn' : ''}>{hm(c.in!)}</span><span className={c.out === null ? 'amg-bad' : early ? 'amg-warn' : ''}>{c.out !== null ? hm(c.out) : k === 'live' ? '勤務中' : '退勤なし'}</span></>}</Link>}
                        {c.req && <span className="amg-req" aria-label="修正の申請あり">💬</span>}
                        {c.face && <span className={`amg-face ${faceStyles.monthBadge}`} aria-label={(c.faceDetails??['顔照合の要確認']).join('、')} title={(c.faceDetails??['顔照合の要確認']).join('、')}>{c.faceDetails?.length??1}件</span>}
                        {o8 && <span className="amg-o8" aria-label="8時間超">8h超</span>}
                      </td>
                    );
                  })}
                  <td className="amg-tot"><b className="num">{hh(t.min)}</b><small className="num" title={`勤務${t.days}日／シフト${t.plan}日`}>{t.days}日{t.plan ? `/${t.plan}` : ''}</small></td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={days.length + 2} className="sub" style={{ padding: 16 }}>この月の勤務・シフトはありません</td></tr>}
          </tbody>
          <tfoot>
            <tr>
              <th className="amg-name">日の合計</th>
              {days.map((d) => { const x = tot.day.get(d.d); return <td key={d.d} className="amg-c amg-sum">{x ? <><b className="num">{x.n}人</b><small className="num">{hh(x.min)}h</small></> : ''}</td>; })}
              <td className="amg-tot"><b className="num">{hh(tot.min)}</b><small>時間</small></td>
            </tr>
          </tfoot>
        </table>
      </div>
      {bulk.editor}{bulk.toastNode}
      <p className="sub amg-legend">
        <span className="lg fixed">修正・自動退勤あり</span><span className="lg missing">退勤なし</span><span className="lg absent">シフトあり・打刻なし</span>
        <span className="lg warn">遅刻・早退（シフトと比べて）</span><span className="lg o8">8時間超（12/17〜）</span><span className="lg issb">自動チェックで要対応</span><span>💬 修正の申請あり</span>
        <span>「計」の「8日/11」は、勤務した日数／シフトの日数。</span>
        　マスや日付を押すと、その日の画面（打刻の直し・申請の承認）に移ります。
      </p>
    </div>
  );
}
