import { dayReports, snapshotOf } from '@/lib/workday-report';
import { punchesBetween, publishedShifts } from '@/lib/data';
import { shiftDeviation } from '@/lib/shift-deviation';
import Link from '@/components/IntentLink';
import { headers } from 'next/headers';
import { requireManager } from '@/lib/auth';
import { reportData } from '@/lib/report';
import { reportGross, nightPremium } from '@/lib/calc';
import { jstParts, yen, dateLabel, daysInMonth } from '@/lib/time';
import { sql } from '@/lib/db';
import { expenseTotals, formNames, travelHasContent, travelTotals } from '@/lib/expenses';
import { approvedClaims, claimsReady } from '@/lib/staff-expenses-data';
import { claimSummary } from '@/lib/staff-expenses';
import { expenseSecret, formSync, monthData, type FormResult } from '@/lib/expenses-data';
import { gasFormsScript } from '@/lib/gas-forms';
import { archiveOverview, archiveSecret, archiveDestination } from '@/lib/drive-archive';
import { ScriptBox } from '../payslips/PayslipAdmin';
import { RotateExpenseSecret } from '../expenses/ExpenseAdmin';
import { anomaliesFor } from '@/lib/anomaly-data';
import { Findings } from '../attendance/Findings';

const dt = (d: Date) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
const STATUS: Record<FormResult['status'], string> = {
  created: '新しく作りました', saved: '保存し直しました', unchanged: '保存済み（変わりなし）',
  edited: 'ドライブで直されているため、上書きしていません', exists: '同じ名前のファイルが前からあるため、保存していません', error: '保存できませんでした',
};

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ ym?: string }> }) {
  const u = await requireManager();
  const admin = u.role === 'admin';
  const sp = await searchParams;
  const now = jstParts().date;
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? '') ? sp.ym! : now.slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const expensesReady=admin&&await claimsReady();
  const [{ rows, warnings, header }, [{ report_email }], exp, sync, claims, found, reportRows, reportPunches, reportPlans] = await Promise.all([
    reportData(y, m),
    sql<{ report_email: string }[]>`select report_email from settings where id = 1`,
    admin ? monthData(ym) : Promise.resolve(null),
    admin ? formSync().catch(() => null) : Promise.resolve(null),
    expensesReady ? approvedClaims(ym) : Promise.resolve([]),
    anomaliesFor(null, `${ym}-01`, `${ym}-${String(daysInMonth(y, m)).padStart(2, '0')}`),
    dayReports(`${ym}-01`,`${ym}-${String(daysInMonth(y,m)).padStart(2,'0')}`),
    punchesBetween(`${ym}-01`,`${ym}-${String(daysInMonth(y,m)).padStart(2,'0')}`),
    publishedShifts(`${ym}-01`,`${ym}-${String(daysInMonth(y,m)).padStart(2,'0')}`),
  ]);
  // 給与計算の前に見るもの：8時間超と、直す必要のあるもの・確認するもの（参考は除く）
  const days = new Map<string,typeof reportPunches>();
  for(const p of reportPunches) {
    const key=`${p.staff_id}|${p.work_date}`;
    (days.get(key) ?? days.set(key,[]).get(key)!).push(p);
  }
  const reportDue = [...days.values()].flatMap(ps=>{
    const {staff_id,work_date}=ps[0];
    const plan=reportPlans.find(s=>s.staff_id===staff_id&&s.work_date===work_date);
    const d=shiftDeviation(ps,work_date,plan?{start:plan.start_min,end:plan.end_min,parts:plan.parts}:null);
    if(d.report==='none')return [];
    const r=reportRows?.find(r=>r.staff_id===staff_id&&r.work_date===work_date&&r.punch_snapshot===snapshotOf(ps));
    return r?.status==='reviewed'?[]:[{staff_id,work_date,status:r?.status==='submitted'?'確認待ち':d.report==='possible'?'休憩・退勤確認':'未提出'}];
  });
  const over8 = found.filter((f) => f.code === 'over8');
  const provisional = found.filter(f => f.code === 'auto');
  const check = found.filter((f) => f.level !== 'info');
  const shift = (k: string, n: number) => { const [yy, mm] = k.split('-').map(Number); const t = yy * 12 + (mm - 1) + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
  const cur = now.slice(0, 7);
  // 打刻がある月（＝報告を出せる月）の一覧。新しい順。
  const hist = await sql<{ ym: string; n: number }[]>`
    select to_char(work_date, 'YYYY-MM') as ym, count(distinct p.staff_id)::int as n
    from punches p join staff s on s.id = p.staff_id
    where not p.voided and s.pay_type = 'hourly' and work_date < ${now}
    group by 1 order by 1 desc limit 12`;
  const total = rows.reduce((a, r) => a + reportGross(r), 0);
  const hm = (x: number) => `${Math.floor(x / 60)}時間${String(x % 60).padStart(2, '0')}分`;
  const names = formNames(ym, header.payD);
  const staffExpense = claimSummary(claims);
  const cash = exp ? expenseTotals(exp.items).total : 0;
  const travel = exp?.travel && travelHasContent(exp.travel) ? travelTotals(exp.travel).net : 0;
  const mine = sync?.results.find((r) => r.ym === ym);
  const archive=admin?await archiveOverview(ym):null;
  const setup = admin ? { secret: await expenseSecret(), appUrl: await appUrlOf(), archiveKey: archiveSecret(), destination:archiveDestination() } : null;

  return (
    <>
      <div className="ph">
        <span className="sub">税理士事務所に送る毎月の報告。数字は支給月です（{m}月分 → {names.yymm}）</span>
        <span className="grow" />
        <div className="monthnav">
          <Link className="btn" href={`/manage/report?ym=${shift(ym, -1)}`} aria-label="前の月">‹</Link>
          <b className="num">{y}年{m}月分</b>
          {ym < cur ? <Link className="btn" href={`/manage/report?ym=${shift(ym, 1)}`} aria-label="次の月">›</Link> : <span className="btn" aria-disabled="true" style={{ opacity: .4 }}>›</span>}
        </div>
      </div>

      {reportDue.length>0 && <div className="banner bad" role="alert"><span><b>超過勤務報告・確認が必要な日が{reportDue.length}件あります。</b>　給与を確定する前に本人の実績と報告内容を確認してください（実際の勤務・給与を削るものではありません）。
        {reportDue.slice(0,15).map((r,i)=><span key={i}> <Link href={`/manage/attendance?d=${r.work_date}`}>{dateLabel(r.work_date)}・{r.status}</Link></span>)}</span></div>}
      {provisional.length > 0 && <div className="banner bad" role="alert"><span><b>仮の自動退勤が{provisional.length}日分未確認です。給与確定前に確認してください。</b>　実際の退勤・休憩を本人に確認して勤怠実績を修正してください（8時間超も記録・集計します）。</span></div>}
      {over8.length > 0 && (
        <div className="banner warn"><span><b>8時間を超えて勤務した日が{over8.length}件あります（12/17〜）。</b>　給与計算の前に確認してください（8時間を超えた分は残業時間に入っています）：
          {over8.slice(0, 10).map((f, i) => <span key={i}>{i ? '、' : ''}<Link href={`/manage/attendance?d=${f.date}`}>{f.name} {dateLabel(f.date)}（{f.text.replace(/^実働 /, '').replace(/（.*$/, '')}）</Link></span>)}{over8.length > 10 ? ` ほか${over8.length - 10}件` : ''}</span></div>
      )}
      <Findings items={check} title={`給与計算の前に確認（${m}月の勤怠の自動チェック）`} open={check.some((f) => f.level === 'bad')} />
      <section className="card rp-main">
        <div className="rp-head">
          <div className="rp-file">
            <span className="rp-ic" aria-hidden="true">⇩</span>
            <div><b>{names.file}</b><span className="sub">{m}月{header.last}日締・{header.payM}月{header.payD}日支給　送り先：{report_email}</span></div>
          </div>
          <a className="btn primary rp-dl" href={`/api/report?ym=${ym}`} download>Excel を出力</a>
        </div>
        <div className="kv rp-kv">
          <div><span>給与（アルバイト）</span><b>{new Set(rows.map((r) => r.name)).size}人・{yen(total)}</b></div>
          {admin && <div><span>現金経費精算</span><b>{yen(cash)}</b></div>}
          {admin && <div><span>旅費精算</span><b>{yen(travel)}</b></div>}
          {admin && <div><span>スタッフ立替精算（給与と別）</span><b>{expensesReady?yen(staffExpense.reimbursement):'準備中'}</b><Link href={'/manage/staff-expenses?ym='+ym}>申請確認</Link></div>}
          <div><span>入っているシート</span><b className="rp-sheets">給与報告・現金経費精算・旅費精算{expensesReady?'・スタッフ立替経費':''}</b></div>
        </div>
        {admin ? (
          <p className="sub" style={{ margin: 0 }}>
            経費・旅費は <Link href={`/manage/expenses?ym=${ym}`}>経費・旅費精算</Link> で入れた内容が入ります。
            {mine
              ? <span className={mine.status === 'error' || mine.status === 'edited' || mine.status === 'exists' ? 'warn-t' : 'ok-t'}>　ドライブ（給与報告／{mine.folder ?? names.folder}）：{STATUS[mine.status]}（{dt(new Date(sync!.at))}）{mine.url && <> <a href={mine.url} target="_blank" rel="noopener noreferrer">開く</a></>}</span>
              : sync ? <>　ドライブへの自動保存は、今月分と（支給日までは）先月分です。</> : <>　下の「ドライブに毎月自動で保存する」を設定すると、ドライブにも自動で保存されます。</>}
          </p>
        ) : <p className="sub" style={{ margin: 0 }}>経費精算・旅費精算のシートは、上塚さんが出力したときだけ中身が入ります。</p>}
        {archive&&<p className="sub" style={{margin:0}}><b>Excel出力コピーのドライブ保管：</b>{archive.enabled?`保管済み ${archive.archived}件・保管待ち ${archive.pending}件（既存会社GASから1時間ごと）`:'連携停止中。Excelは端末にのみ出力されます。'}</p>}
      </section>

      {warnings.length > 0 && <div className="banner warn"><span><b>退勤の打刻がない勤務が{warnings.length}件あり、報告から除いています。</b>　「勤怠実績」で修正申請を承認してから出力してください：{warnings.slice(0, 6).map((w) => `${w.name} ${dateLabel(w.date)}`).join('、')}{warnings.length > 6 ? ' ほか' : ''}</span></div>}

      <h2 className="sec">給与報告の中身<span className="sub">　{rows.length}行</span></h2>
      <div className="grid-wrap"><table className="tbl stack dense" style={{ minWidth: 820 }}>
        <thead><tr><th>所属</th><th>氏名</th><th>出勤日数</th><th>勤務時間</th><th>残業時間</th><th>深夜勤務・手当</th><th>時給</th><th>通勤手当日額</th><th>総支給額（見込み）</th></tr></thead>
        <tbody>
          {rows.map((r, i) => <tr key={i}><td data-label="所属" className="pc-only">{r.store}</td><td className="head"><b>{r.name}</b>{r.firstDate && <span className="sub" style={{ marginLeft: 6 }}>{Number(r.firstDate.slice(5, 7))}/{Number(r.firstDate.slice(8))}〜{Number(r.lastDate!.slice(5, 7))}/{Number(r.lastDate!.slice(8))}の勤務</span>}</td><td data-label="出勤日数" className="num">{r.days}日</td><td data-label="勤務時間" className="num">{hm(r.regularMin)}</td><td data-label="残業時間" className={`num${r.overtimeMin ? '' : ' hide-sp'}`}>{r.overtimeMin ? hm(r.overtimeMin) : '—'}</td><td data-label="深夜勤務・手当" className="num">{r.nightMin ? <>{hm(r.nightMin)} / {yen(nightPremium(r))}{r.nightEstimated&&<span className="sub">（要確認）</span>}</> : "—"}</td><td data-label="時給" className="num">{yen(r.hourly)}</td><td data-label="通勤手当日額" className={`num${r.transport ? '' : ' hide-sp'}`}>{r.transport ? yen(r.transport) : '—'}</td><td data-label="総支給額（見込み）" className="num amt"><b>{yen(reportGross(r))}</b></td></tr>)}
          {!rows.length && <tr><td colSpan={9} className="sub">この月の勤務実績はまだありません</td></tr>}
        </tbody>
      </table></div>
      <p className="sub" style={{ marginTop: 8 }}>勤務時間は1日8時間までを「勤務時間」、超えた分を「残業時間」に入れます。深夜勤務は原則避けてください。2027年1月以降は深夜時間の25%割増を深夜手当欄（P列）に加算します。休憩位置が未確認の場合は過少支給防止のため上限で仮計算し、給与確定前に必ず確認してください。2026年以前の報告は自動変更せず、深夜実績がある日は別途確認・精算してください。月の途中で時給が変わった人は時給ごとに行を分けます。基本給・時間外手当・総支給額はフォームの計算式で計算されます。社員欄（上塚社長：社会保険「無」）はひな形のままです。</p>

      <div className="rp-bottom">
        {hist.length > 0 && (
          <section className="card">
            <b>月ごとの給与報告フォーム</b>
            <p className="sub" style={{ margin: '2px 0 8px' }}>修正申請を承認したあとに出し直すと、修正後の内容になります。</p>
            <div className="mlist">
              {hist.map((h) => {
                const [hy, hmm] = h.ym.split('-').map(Number);
                const n = formNames(h.ym, header.payD);
                return (
                  <div key={h.ym} className={`mrow${h.ym === ym ? ' on' : ''}`}>
                    <Link href={`/manage/report?ym=${h.ym}`}><b>{hy}年{hmm}月分</b><span className="sub">{n.file}・{h.n}人</span></Link>
                    <a className="btn" href={`/api/report?ym=${h.ym}`} download aria-label={`${n.file}を出力`}>⇩</a>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {setup && (
          <details className="card ex-setup">
            <summary><b>ドライブに毎月自動で保存する</b>{sync ? <span className="ok-t">（設定済み）</span> : <span className="sub">（はじめに1回だけ）</span>}</summary>
            <p className="sub" style={{ margin: '8px 0 10px' }}>
              支給月の既存フォルダ（例：{names.folder}）があれば再利用し、新規のみ「{names.folder.replace('支給分','dot')}」を作成します。同月フォルダが複数ある場合は保存を停止します。領収証は同じ支給月の配下の「領収証」フォルダへ保管します。ドライブで手で直したファイルは上書きしません。
              管理者が出力したExcelの正確なコピーも同じ支給月のフォルダに別名で保存します。給与Excel・領収証とも既存の「リンクを知っている全員・閲覧者（検索不可）」共有を維持します。新規の公開権限は付けず、検索可能・編集可能・確認不能な共有は保存を停止します。リンク共有には個人情報が含まれるため、リンクの取り扱いに注意してください。
            </p>
            <ol className="steps">
              <li>会社の Google アカウントで既存の給与報告 Apps Script プロジェクトを開く（別のプロジェクトを作らない）</li>
              <li>既存スクリプトをバックアップし、下のスクリプトに差し替え、保存（💾）</li>
              <li>上の関数の選択欄で <b>setup</b> を選んで「実行」→ Google の許可画面で「許可」（ドライブにファイルを作るための許可です）</li>
              <li>この画面を開き直すと「ドライブ：新しく作りました」と出ます。以後は1時間ごとに保存されます</li>
            </ol>
            <p className="sub">{setup.archiveKey?'領収証・Excel出力の保管許可あり。既存会社GASを更新した場合、1時間以内を目安に処理します。':'領収証・Excel出力の保管連携は停止中です。現在は従来の給与報告保存のみ。'}</p>
            {setup.destination?<div style={{ marginTop: 10 }}><ScriptBox code={gasFormsScript(setup.appUrl, setup.secret, setup.archiveKey, setup.destination)} /></div>:<p className="sub">ドライブ保存先が未設定のため、新しいスクリプトの発行を停止しています。既存の給与報告GASはそのまま利用できます。</p>}
            <p className="sub" style={{ margin: '8px 0 0' }}>スクリプトの中の合言葉（SECRET）は給与報告、ARCHIVE_SECRETは領収証・出力コピー専用の鍵です。他の人に見せないでください。漏れたときは作り直して、スクリプトを貼り替えてください。</p>
            <div style={{ marginTop: 8 }}><RotateExpenseSecret /></div>
          </details>
        )}
      </div>
    </>
  );
}

async function appUrlOf() {
  const h = await headers();
  return `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('host')}`;
}
