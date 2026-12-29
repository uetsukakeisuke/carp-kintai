import { dayReports, snapshotOf } from '@/lib/workday-report';
import { shiftDeviation, deviationText } from '@/lib/shift-deviation';
import { WorkdayReportForm } from '@/components/WorkdayReportForm';
import Link from '@/components/IntentLink';
import { requireUser } from '@/lib/auth';
import { punchesBetween, publishedShifts, listCorrections } from '@/lib/data';
import { summarizeDay, shownPunches, autoBreakDay, enteredBreak, planCost, type PunchKind } from '@/lib/calc';
import { jstParts, daysInMonth, ymd, weekday, WD, hm, hshort, dateLabel, hoursLabel, addDays } from '@/lib/time';
import { PunchLog, STATE_LABEL, reqLabels } from '@/components/PunchLog';
import { isProvisionalOut } from '@/lib/work-rules';
import { CorrectionForm } from './CorrectionForm';
import { TaskList } from '@/components/TaskList';
import { tasksOfStore, storeOf, toItem } from '@/lib/tasks';
import { sql } from '@/lib/db';
import { ledgerBrief } from '@/lib/brief-data';
import { LedgerBrief } from '@/components/LedgerBrief';
import { partsText, isSplit } from '@/lib/shift-parts';
import { listSlots } from '@/lib/slots';
import { fillCount, byStaff, canSelfEdit } from '@/lib/slot-rules';

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ ym?: string; d?: string }> }) {
  const u = await requireUser();
  const sp = await searchParams;
  const now = jstParts();
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? '') ? sp.ym! : now.date.slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const nd = daysInMonth(y, m), from = ymd(y, m, 1), to = ymd(y, m, nd);
  const sel = sp.d && sp.d.startsWith(ym) ? sp.d : now.date.startsWith(ym) ? now.date : from;
  const storeId = u.store_id ?? (await storeOf(u.id));
  const [punches, shifts, reqs, tasks, ledger, crew, slots, storeShifts, [period], reports] = await Promise.all([
    punchesBetween(from, to, u.id), publishedShifts(from, to, { staffId: u.id }), listCorrections({ staffId: u.id }),
    storeId ? tasksOfStore(storeId, from, to) : Promise.resolve([]), ledgerBrief(),
    // 選んだ日に出勤する人（みんなのシフトと同じ内容。時給などは出さない）
    storeId ? sql<{ staff_id: number; name: string; start_min: number; end_min: number }[]>`
      select p.staff_id, s.name, p.start_min, p.end_min from published_shifts p join staff s on s.id = p.staff_id
      where p.store_id = ${storeId} and p.work_date = ${sel} order by p.start_min, p.end_min, s.sort, s.id` : Promise.resolve([]),
    storeId ? listSlots(storeId, from, to) : Promise.resolve([]),
    storeId ? publishedShifts(from, to, { storeId }) : Promise.resolve([]),
    sql<{ status: string }[]>`select status from shift_periods where store_id = ${storeId ?? 0} and year = ${y} and month = ${m}`,
    dayReports(from,to,u.id),
  ]);
  const published = !!period && period.status !== 'draft'; // 公開前は希望の段階なので「空き」は出さない
  // 勤務枠：その日の枠と、公開されたシフトで数えた人数
  const slotsOn = (k: string) => {
    const ds = slots.filter((x) => x.work_date === k);
    const c = fillCount(ds, byStaff(storeShifts.filter((r) => r.work_date === k)).map((r) => ({ start: r.start_min, end: r.end_min, parts: r.parts })));
    return ds.map((x) => ({ x, n: c[x.id] ?? 0 }));
  };
  const openOn = (k: string) => (!published || k < now.date ? 0 : slotsOn(k).filter((o) => canSelfEdit(k, o.x.start_min)).reduce((a, o) => a + Math.max(0, o.x.capacity - o.n), 0));
  // 予定表は「全体 → 自分 → ほかの人」の順に並べる（カレンダーのマスには先頭の1件を出す）
  const rank = (t: { staff_id: number | null }) => (t.staff_id === null ? 0 : t.staff_id === u.id ? 1 : 2);
  const dayTasks = (k: string) => tasks.filter((t) => t.work_date === k).sort((a, b) => rank(a) - rank(b));
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;

  let planDays = 0, planMin = 0, workDays = 0, workMin = 0, issues = 0;
  const cells = [];
  for (let i = 0; i < weekday(from); i++) cells.push(<div key={`b${i}`} className="cc blank" />);
  for (let d = 1; d <= nd; d++) {
    const k = ymd(y, m, d), w = weekday(k);
    const sh = shifts.find((s) => s.work_date === k);
    const ps = punches.filter((p) => p.work_date === k);
    const s = summarizeDay(ps, { date: k, isPast: k < now.date, now: k === now.date ? now.minute : null, plan: sh ? { start: sh.start_min, end: sh.end_min } : null });
    if (sh) { planDays++; planMin += planCost({ start: sh.start_min, end: sh.end_min, parts: sh.parts }, 0).workMin; }
    if (s.firstIn !== null) { workDays++; workMin += s.workMin; }
    let badge = null;
    if (s.state === 'done') badge = <span className="cs ok">出勤済</span>;
    else if (s.state === 'working' || s.state === 'break') badge = <span className="cs now">{s.state === 'break' ? '休憩中' : '勤務中'}</span>;
    else if (s.state === 'missing' || s.state === 'absent') { badge = <span className="cs bad">{s.state === 'missing' ? '退勤なし' : '未出勤'}</span>; issues++; }
    if (ps.some(isProvisionalOut)) { badge = <span className="cs bad">仮退勤</span>; if (s.state !== 'missing' && s.state !== 'absent') issues++; }
    const deviation = shiftDeviation(ps,k,sh?{start:sh.start_min,end:sh.end_min,parts:sh.parts}:null,k===now.date?now.minute:undefined);
    if(deviation.report!=='none' && !reports?.some(r=>r.work_date===k && r.punch_snapshot===snapshotOf(ps))) { badge=<span className="cs bad">報告要確認</span>; if(s.state!=='missing' && s.state!=='absent' && !ps.some(isProvisionalOut)) issues++; }
    else if(deviation.reason!=='none' && !ps.some(isProvisionalOut)) badge=<span className="cs bad">シフト外</span>;
    const cls = ['cc', w === 0 ? 'sun' : w === 6 ? 'sat' : '', k === now.date ? 'today' : '', k === sel ? 'sel' : '', sh ? 'has' : ''].filter(Boolean).join(' ');
    cells.push(
      <Link key={k} className={cls} href={`/me/calendar?ym=${ym}&d=${k}`} scroll={false} aria-label={`${m}月${d}日${sh ? ' シフトあり' : ''}`}>
        <span className="cn">{d}</span>
        {sh && <span className={`csh${isSplit(sh.parts) ? ' split' : ''}`} title={isSplit(sh.parts) ? partsText(sh.parts, '\n') : undefined}><span>{hshort(sh.start_min)}</span><span>{hshort(sh.end_min)}</span></span>}
        {(() => {
          // 受発注の入荷・出荷（今日以降。全員に出す）
          const lb = k >= now.date ? ledger?.byDate.get(k) : undefined;
          if (!lb || (!lb.ins.length && !lb.outs.length)) return null;
          const late = [...lb.ins, ...lb.outs].some((x) => x.late);
          return (
            <span className={`clb${late ? ' late' : ''}`} title={`入荷${lb.ins.length}件・出荷${lb.outs.length}件${late ? '（遅れあり）' : ''}`}>
              {lb.ins.length > 0 && <i className="in">入<span className="w">荷</span>{lb.ins.length}</i>}
              {lb.outs.length > 0 && <i className="out">出<span className="w">荷</span>{lb.outs.length}</i>}
            </span>
          );
        })()}
        {(() => { const dt = dayTasks(k); return dt.length > 0 && <span className="ctk" title={dt.map((t) => t.title).join('\n')}><span className="ctk-n">予定{dt.length}</span><span className="ctk-t">{dt[0].title}</span>{dt.length > 1 && <span className="ctk-more">ほか{dt.length - 1}件</span>}</span>; })()}
        {(() => { const o = openOn(k); return o > 0 ? <span className="cslot">空き{o}</span> : null; })()}
        {badge}
      </Link>,
    );
  }
  const sh = shifts.find((s) => s.work_date === sel);
  const ps = punches.filter((p) => p.work_date === sel);
  const s = summarizeDay(ps, { date: sel, isPast: sel < now.date, now: sel === now.date ? now.minute : null, plan: sh ? { start: sh.start_min, end: sh.end_min } : null });
  const deviation = shiftDeviation(ps,sel,sh?{start:sh.start_min,end:sh.end_min,parts:sh.parts}:null,sel===now.date?now.minute:undefined);
  const snapshot = snapshotOf(ps);
  const report = reports?.find(r=>r.work_date===sel && r.punch_snapshot===snapshot);
  const myReqs = reqs.filter((r) => r.work_date === sel);
  const KIND_ORDER: PunchKind[] = ['in', 'break_start', 'break_end', 'out'];
  // 今日からあとの日は、受発注の入荷・出荷の予定も出す
  const showLedger = !!(ledger && sel >= now.date);
  const selTasks = dayTasks(sel);

  return (
    <div className="narrow">
      <div className="summary three">
        <div className="card"><div className="k">シフト</div><div className="mid num">{planDays}日</div><div className="sub num">{(planMin / 60).toFixed(1)}h</div></div>
        <div className="card"><div className="k">出勤した日</div><div className="mid num">{workDays}日</div><div className="sub num">{(workMin / 60).toFixed(1)}h</div></div>
        <div className="card"><div className="k">要確認</div><div className={`mid num${issues ? ' bad-t' : ''}`}>{issues}件</div><div className="sub">打刻漏れなど</div></div>
      </div>
      <div className="calnav">
        <Link className="btn" href={`/me/calendar?ym=${prev}`} aria-label="前の月">‹ 前月</Link>
        <h2>{y}年{m}月</h2>
        <Link className="btn" href={`/me/calendar?ym=${next}`} aria-label="次の月">翌月 ›</Link>
      </div>
      <div className="calgrid">
        {WD.map((x, i) => <div key={x} className={`cw${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}`}>{x}</div>)}
        {cells}
      </div>
      {ledger && (
        <p className="sub cal-legend">
          <span><i className="clb-k in">入</i>入荷・</span><span><i className="clb-k out">出</i>出荷の件数</span>
          <span>（受発注台帳 {new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ledger.at)}時点）。日を押すと品名が出ます。</span>
        </p>
      )}
      <div className="caldet">
        <div className="row"><b>{dateLabel(sel)}</b>{s.state !== 'none' && <span className={`stt s-${s.state}`}>{STATE_LABEL[s.state]}</span>}
          {s.segments.length > 1 && <span className="flag f-re">{s.segments.length}回に分けて勤務</span>}</div>
        <div className="cdrow"><span className="sub">シフト</span><span className="num">{sh ? (isSplit(sh.parts)
          ? <><b>{hm(sh.start_min)}〜{hm(sh.end_min)}</b><span className="sub" style={{ fontFamily: 'inherit' }}>　勤務 {hoursLabel(planCost({ start: sh.start_min, end: sh.end_min, parts: sh.parts }, 0).workMin)}（{sh.parts.length}回に分かれています）</span>
              <span className="cdparts">{sh.parts.map(([a, b]) => <span key={a} className="nchip">{hm(a)}〜{hm(b)}</span>)}</span></>
          : `${hm(sh.start_min)}〜${hm(sh.end_min)}`) : 'なし'}</span></div>
        <div className="cdrow"><span className="sub">打刻</span><span><PunchLog punches={shownPunches(ps, sel)} /></span></div>
        {s.firstIn !== null && <div className="cdrow"><span className="sub">実働</span><span className="num">{hoursLabel(s.workMin)}{s.breakMin ? `（休憩 ${s.breakMin}分${s.breakAuto ? '・自動' : ''}）` : autoBreakDay(sel) && !s.breakAuto ? '（休憩なし）' : ''}</span></div>}
        {deviation.reason!=='none' && <div className="banner bad"><span><b>{deviationText(deviation)}</b>　シフト内 {hoursLabel(deviation.insideMin)}・シフト外 {hoursLabel(deviation.outsideMin)}{deviation.uncertain?'（参考）':''}。実際の勤務 {hoursLabel(deviation.actualMin)} は削りません。</span></div>}
        {deviation.report!=='none' && <div className="banner bad"><span><b>{deviation.report==='required'?'実働8時間超・勤務報告書が必要':'8時間超の可能性・実際の退勤と休憩を確認'}</b>　{report?report.status==='reviewed'?'確認済み':'提出済み・管理者確認待ち':!reports?'報告書の保存設定が未完了です。管理者へ連絡してください。':!s.complete||deviation.provisional?'実際の退勤時刻を確認してください。':autoBreakDay(sel)&&enteredBreak(ps)===null?'実際の休憩時間を下の打刻修正から申請し、承認後に報告書を提出してください。':'以下から報告書を提出してください。'}</span></div>}
        {deviation.report==='required' && reports && !report && s.complete && !deviation.provisional && (!autoBreakDay(sel)||enteredBreak(ps)!==null) && <WorkdayReportForm date={sel} snapshot={snapshot} breakMin={s.breakMin}/>}
        {ps.some(isProvisionalOut) && <div className="banner bad"><span><b>仮退勤・実績未確認：</b>{ps.filter(isProvisionalOut).map(p => hm(p.minute)).join('・')}。実際の退勤と休憩を確認してください。8時間超の勤務も正確に申告してください。複数回勤務した日は店長にどの打刻を直すか伝えてください。</span></div>}
        {(['pending', 'approved', 'rejected'] as const).map((st) => {
          const qs = myReqs.filter((q) => q.status === st).sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
          return qs.length ? <div key={st} className={`reqst q-${st}`}>{reqLabels(qs, sel).map(([a, b]) => `${a} ${b}`).join('・')} に修正 ・ {st === 'pending' ? '承認待ち' : st === 'approved' ? '承認されました' : '却下されました'}</div> : null;
        })}
        {sel <= now.date && (ps.length>0 || sh) && (
          <CorrectionForm key={sel} autoBreakOn={autoBreakDay(sel)} breakNow={enteredBreak(ps)} allPunches={ps.map(({kind,minute})=>({kind,minute}))} date={sel} current={(['in', 'break_start', 'break_end', 'out'] as PunchKind[]).map((k) => ({ kind: k, minute: ps.find((p) => p.kind === k)?.minute ?? null }))}
            shiftOutside={deviation.reason!=='none' && !!sh && s.segments.length <= 1} suggested={ps.some(isProvisionalOut) && s.segments.length === 1 ? 'out' : s.state === 'done' && autoBreakDay(sel) ? [] : s.state === 'missing' ? (ps.at(-1)?.kind==='break_start'&&!autoBreakDay(sel)?['break_end','out']:'out') : s.firstIn === null && sel < now.date ? (s.lastOut!==null||ps.some(p=>p.kind==='out')?'in':['in','out']) : 'in'} planStart={sh?.start_min ?? null} planEnd={sh?.end_min ?? null} />
        )}
        <div className="cdday">
          <div className="brief-h"><b>この日の予定</b></div>
          <div className="cdsec">
            <div className="cdsec-h">予定表</div>
            <TaskList key={sel} items={selTasks.map(toItem)} meId={u.id} canCheck={sel <= now.date && sel >= addDays(now.date, -1)} empty="予定表に書かれた予定はありません。" />
          </div>
          {slotsOn(sel).length > 0 && (
            <div className="cdsec">
              <div className="cdsec-h">勤務枠</div>
              <div className="cdcrew">{slotsOn(sel).map(({ x, n }) => (
                <span key={x.id} className={`nchip${published && n < x.capacity ? ' cslot-open' : ''}`}>{x.label && <b>{x.label}</b>} <span className="num">{hm(x.start_min)}〜{hm(x.end_min)}</span> <span className="num">{published ? `${n}/${x.capacity}人` : `枠${x.capacity}人`}</span></span>
              ))}</div>
              {sel >= now.date && <p className="sub" style={{ margin: '6px 0 0' }}>空きのある枠には <Link href={`/me/shifts?ym=${ym}&d=${sel}`}>シフト表</Link> から入れます（公開前の月は <Link href={`/me/hopes?ym=${ym}`}>シフト希望</Link> から）。</p>}
            </div>
          )}
          <div className="cdsec">
            <div className="cdsec-h">出勤する人</div>
            {crew.length
              ? <div className="cdcrew">{crew.map((c) => <span key={c.staff_id} className={`nchip${c.staff_id === u.id ? ' me' : ''}`}><b>{c.name}</b> <span className="num">{hm(c.start_min)}〜{hm(c.end_min)}</span></span>)}</div>
              : <p className="sub" style={{ margin: 0 }}>公開されたシフトはまだありません。</p>}
          </div>
          {showLedger && <div className="cdsec"><LedgerBrief brief={ledger!.byDate.get(sel) ?? null} date={sel} receivedAt={ledger!.at} /></div>}
        </div>
      </div>
      <p className="sub" style={{ marginTop: 12 }}>シフトと予定表は、Googleカレンダーやスマホのカレンダーにも自動で入れられます → <Link href="/me/settings">設定</Link></p>
    </div>
  );
}
