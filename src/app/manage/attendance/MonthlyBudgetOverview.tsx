import { Suspense } from 'react';
import Link from '@/components/IntentLink';
import { attendanceBudget } from '@/lib/attendance-budget-data';
import type { AttendanceBudget, BudgetStore } from '@/lib/attendance-budget';
import { yen, hm } from '@/lib/time';
import styles from './MonthlyBudgetOverview.module.css';

const signed = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '±') + yen(Math.abs(n));
const ratio = (x: number, y: number) => y > 0 ? (x / y * 100).toFixed(1) + '%' : '—';
const shortDate = (s: string) => Number(s.slice(5,7)) + '/' + Number(s.slice(8));

export function BudgetView({data, storeId, now}: {data: AttendanceBudget; storeId: number; now: {date:string; minute:number}}) {
  const [year, month] = data.month.split('-').map(Number);
  const { actual, monthPlan, budget, planThrough, publishedThrough, publishedMonth, budgetThrough, actualThrough, incomplete, missingRate, planMissingRate, publishedMissingRate, live } = data;
  const current = data.month === now.date.slice(0,7);
  const variance = actual - planThrough, publishedVariance=actual-publishedThrough, budgetVariance=actual-budgetThrough, remaining = budget - actual;
  return <section className={styles.panel} aria-label="月間人件費の予算比較">
    <div className={styles.header}><div><h2>{year}年{month}月の人件費・予算比較</h2><span>打刻とシフトを同じ基準で比較（概算）</span></div>
      <Link className="btn ghost" href={`/manage/shifts?store=${storeId}&ym=${data.month}`}>シフト管理 ›</Link></div>
    <div className={styles.grid}>
      <div className={styles.card}><span>実績人件費（概算）</span><strong className={styles.actual}>{actualThrough ? yen(actual) : '—'}</strong><small>{actualThrough ? (current ? `${shortDate(actualThrough)} ${hm(now.minute)} 時点` : `${shortDate(actualThrough)} まで`) : 'まだ集計対象日なし'}{live > 0 ? `・勤務中 ${live}人日 含む` : ''}</small></div>
      <div className={styles.card}><span>シフト予定人件費（月全体）</span><strong>{yen(monthPlan)}</strong><small>編集済の予定・下書き含む<br />公開済（月全体） {yen(publishedMonth)}</small></div>
      <div className={styles.card}><span>月間予算</span><strong>{budget > 0 ? yen(budget) : '未設定'}</strong><small>予定の予算比 {ratio(monthPlan, budget)}</small></div>
      <div className={styles.card}><span>実績の予算消化率</span><strong className={budget > 0 && remaining < 0 ? styles.over : ''}>{actualThrough ? ratio(actual,budget) : '—'}</strong><div className={styles.bar} aria-hidden="true"><i className={remaining < 0 ? styles.overBar : ''} style={{width: budget > 0 ? Math.max(0, Math.min(100,actual/budget*100)) + '%' : '0%'}} /></div><small>{budget > 0 && actualThrough ? `現時点の予算${remaining < 0 ? '超過' : '残'} ${yen(Math.abs(remaining))}` : '予算未設定・実績対象日の前は計算なし'}</small></div>
    </div>
    {actualThrough && <><div className={styles.compareTitle}>{shortDate(actualThrough)}までの比較{current ? '（予定・予算は本日分も終日含む）' : ''}　差額＝実績 − 予定／予算</div><div className={styles.compare}>
      <div><span>編集シフト予定（下書き含む）</span><b>{yen(planThrough)}</b><small className={variance > 0 ? styles.over : ''}>実績との差 {signed(variance)}</small></div>
      <div><span>公開済シフト予定</span><b>{yen(publishedThrough)}</b><small className={publishedVariance > 0 ? styles.over : ''}>実績との差 {signed(publishedVariance)}</small></div>
      <div><span>同じ日までの予算累計</span><b>{budget > 0 ? yen(budgetThrough) : '未設定'}</b><small className={budget > 0 && budgetVariance > 0 ? styles.over : ''}>{budget > 0 ? '実績との差 ' + signed(budgetVariance) : '比較なし'}</small></div>
    </div></>}
    {(incomplete > 0 || missingRate > 0 || planMissingRate > 0 || publishedMissingRate > 0) && <p className={styles.warn}>
      未集計：{[incomplete ? `出退勤の不足 ${incomplete}人日` : '', missingRate ? `実績の時給未設定 ${missingRate}人日` : '', planMissingRate ? `編集シフトの時給未設定 ${planMissingRate}人日` : '', publishedMissingRate ? `公開済シフトの時給未設定 ${publishedMissingRate}人日` : ''].filter(Boolean).join('・')}。金額に含めていません。
    </p>}
    <details className={styles.details}><summary>日別の人件費・予算をみる</summary>
      <div className={styles.tableWrap}><table><thead><tr><th>日</th><th>実績（概算）</th><th>編集予定</th><th>公開済予定</th><th>実績−編集予定</th><th>日予算</th></tr></thead><tbody>
      {data.days.map(d => <tr key={d.date}><th><Link href={`/manage/attendance?store=${storeId}&d=${d.date}`}>{shortDate(d.date)}</Link>{d.incomplete || d.missingRate ? <small className={styles.over}> 未集計あり</small> : null}</th><td>{d.elapsed ? yen(d.actual) : '—'}</td><td>{yen(d.plan)}</td><td>{yen(d.published)}</td><td className={d.elapsed && d.actual > d.plan ? styles.over : ''}>{d.elapsed ? signed(d.actual - d.plan) : '—'}</td><td>{yen(d.budget)}</td></tr>)}
      </tbody></table></div>
    </details>
    <p className={styles.note}>時給×実働時間（休憩控除後）の目安。月給・残業／深夜割増・交通費・税・控除・経費精算は含みません。現時点の予算残には将来の日の費用を含みません。正式な給与・会計実績とは別の管理用指標です。</p>
  </section>;
}

async function BudgetContent({store,ym,now}:{store:BudgetStore;ym:string;now:{date:string;minute:number}}) {
  try { const data=await attendanceBudget(ym,store,now); return <BudgetView data={data} storeId={store.id} now={now} />; }
  catch { return <section className={styles.panel} role="status">月間人件費の取得に失敗しました。画面を再読み込みしてください。</section>; }
}
export function MonthlyBudgetOverview({store,ym,now}:{store:BudgetStore|undefined;ym:string;now:{date:string;minute:number}}) {
  if (!store || !/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return null;
  return <Suspense fallback={<section className={styles.panel+' '+styles.loading} role="status" aria-busy="true">月間人件費を読み込み中…</section>}><BudgetContent store={store} ym={ym} now={now} /></Suspense>;
}
