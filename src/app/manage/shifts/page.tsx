import { automatedStore, monthlyPeriod } from '@/lib/monthly-shift';
import { sql } from '@/lib/db';
import { Suspense } from 'react';
import { requireManager } from '@/lib/auth';
import Link from '@/components/IntentLink';
import { listStores, monthBundle } from '@/lib/data';
import { jstParts } from '@/lib/time';
import { ShiftBoard } from './ShiftBoard';
import { listSlots } from '@/lib/slots';
import { daysInMonth, ymd } from '@/lib/time';

export default async function ShiftsPage({ searchParams }: { searchParams: Promise<{ ym?: string; store?: string }> }) {
  await requireManager(); // ページでも必ず確かめる（画面の枠の確認と並行して描かれるため）
  const sp = await searchParams;
  const stores = await listStores();
  if (!stores.length) return <div className="empty"><b>店舗が登録されていません</b><Link href="/manage/settings">店舗・端末</Link>で店舗を登録してください。</div>;
  const store = stores.find((s) => s.id === Number(sp.store)) ?? stores[0];
  const now = jstParts().date;
  const [cy, cm] = now.split('-').map(Number);
  const upcoming = cm === 12 ? `${cy + 1}-01` : `${cy}-${String(cm + 1).padStart(2, '0')}`;
  const def = now.slice(0, 7);
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? '') ? sp.ym! : def;
  const [y, m] = ym.split('-').map(Number);
  const [b, slots] = await Promise.all([monthBundle(store.id, y, m), listSlots(store.id, ymd(y, m, 1), ymd(y, m, daysInMonth(y, m)))]);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return (
    <>
      <div className="ph shift-ph">
        <div className="chips">
          {stores.length > 1 && stores.map((s) => <Link key={s.id} className={`btn${s.id === store.id ? ' primary' : ''}`} href={`/manage/shifts?store=${s.id}&ym=${ym}`}>{s.name}</Link>)}
        </div>
        <span className="grow" />
        <div className="monthnav shift-monthnav">
          <Link className="btn" href={`/manage/shifts?store=${store.id}&ym=${prev}`} aria-label="前の月">‹</Link>
          <b className="num">{y}年{m}月</b>
          <Link className="btn" href={`/manage/shifts?store=${store.id}&ym=${next}`} aria-label="次の月">›</Link>
        </div>
        <div className="shift-shortcuts">
          <Link className="btn" href={`/manage/shifts?store=${store.id}&ym=${def}`}>今月</Link>
          <Link className="btn" href={`/manage/shifts?store=${store.id}&ym=${upcoming}`}>来月</Link>
          {b.period && b.period.status!=='draft' && <a className="btn primary" href={`/api/manage/shift-pdf?store=${store.id}&ym=${ym}`} download>月間シフトPDF</a>}
        </div>
      </div>
      {automatedStore(store.id)&&<Suspense fallback={null}><MonthlyRun storeId={store.id} year={y} month={m}/></Suspense>}
      <ShiftBoard
        key={`${store.id}-${ym}`}
        store={{ id: store.id, name: store.name, budget: [store.budget_weekday, store.budget_friday, store.budget_weekend] }}
        year={y} month={m} today={now}
        status={b.period?.status ?? 'draft'}
        staff={b.staff.map((s) => ({ id: s.id, name: s.name, employment: s.employment, transport: s.transport_per_day, monthly: s.pay_type === 'monthly' }))}
        rates={b.rates}
        minWages={b.minWages}
        drafts={b.drafts}
        hopes={b.hopes}
        submitted={b.subs.map((x) => x.staff_id)}
        budgets={b.budgets}
        slots={slots}
      />
    </>
  );
}

async function MonthlyRun({storeId,year,month}:{storeId:number;year:number;month:number}){
 const p=monthlyPeriod(year,month);
 try{const [r]=await sql<{added:number;issues:string[]}[]>`select added,issues from monthly_shift_runs where store_id=${storeId} and year=${year} and month=${month}`;
 return <div className="card" style={{marginBottom:10}}><b>月次自動下書き（管理者確認用）</b><p>募集：{p.open} 〜 {p.deadline}／下書き作成：{p.draftDate}、従業員への公開は手動。</p>{r?<><b>追加 {r.added}件・要確認 {r.issues.length}件</b>{r.issues.length>0&&<details><summary>不足・注意点</summary><ul>{r.issues.map((s,i)=><li key={i}>{s}</li>)}</ul></details>}</>:<span className="sub">自動下書き記録なし（予定日、設定、台帳をご確認ください）</span>}</div>;
 }catch{return <p className="banner warn">月次自動下書きの記録を取得できません。</p>}
}
