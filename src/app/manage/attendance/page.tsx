import { attendanceHistoryStart, showingDetails } from '@/lib/initial-view';
import { dayReports, snapshotOf } from '@/lib/workday-report';
import { shiftDeviation, deviationText } from '@/lib/shift-deviation';
import { WorkdayReportForm } from '@/components/WorkdayReportForm';
import { availablePhotoIds } from '@/lib/punch-photo-data';
import { requireManager } from '@/lib/auth';
import Link from '@/components/IntentLink';
import { listStores, listStaff, punchesBetween, publishedShifts, listCorrections, ratesFor, whoIsWorking } from '@/lib/data';
import { NowWorking } from '@/components/NowWorking';
import { summarizeDay, autoBreakDay, laborCost, wageAt, planCost, type PunchKind } from '@/lib/calc';
import { jstParts, addDays, dateLabel, hm, yen, WD, weekday } from '@/lib/time';
import { STATE_LABEL, reqLabels } from '@/components/PunchLog';
import { FaceCheckOverview, ManagerPunchLog } from './FacePunchDetails';
import { ActionButton } from '@/components/ActionButton';
import { decideCorrectionAction } from '@/app/actions';
import { EditPunchesButton, AddAttendance } from './PunchEditor';
import { partsText, isSplit } from '@/lib/shift-parts';
import { AttendanceTabs } from './AttendanceTabs';
import { Findings } from './Findings';
import { anomaliesFromReads } from '@/lib/anomaly-data';
import { groupByKey, firstByKey, staffDateKey } from '@/lib/attendance-index';
import { dailyLimit, isProvisionalOut } from '@/lib/work-rules';
import { OVER8_FROM } from '@/lib/anomaly';

export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ d?: string; store?: string; review?: string }> }) {
  const viewer=await requireManager(); // ページでも必ず確かめる（画面の枠の確認と並行して描かれるため）
  const sp = await searchParams;
  const now = jstParts();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(sp.d ?? '') ? sp.d! : now.date;
  const weekFrom = addDays(now.date, -13), extendedReview = showingDetails(sp.review), historyFrom = attendanceHistoryStart(weekFrom,sp.review);
  const [stores, staffAll, historyPunches, pending] = await Promise.all([
    listStores(), listStaff({ includeInactive: true }), punchesBetween(historyFrom, now.date), listCorrections({ status: 'pending' }),
  ]);
  const store = stores.find((s) => s.id === Number(sp.store)) ?? stores[0];
  const staff = staffAll.filter(s => s.active && (!store || s.store_id === store.id));
  const punchPromise = d >= historyFrom && d <= now.date ? Promise.resolve(historyPunches.filter(p => p.work_date === d)) : punchesBetween(d, d);
  const [nowBoard, punches, weekShifts, otherDayShifts, rates, reports, photoIds] = await Promise.all([
    d === now.date ? whoIsWorking(null, { staff: staffAll, punches: historyPunches, now }) : Promise.resolve(null),
    punchPromise,
    publishedShifts(weekFrom, now.date, { storeId: store?.id }),
    d < weekFrom || d > now.date ? publishedShifts(d, d, { storeId: store?.id }) : Promise.resolve(null),
    ratesFor(staff.map(s => s.id)),
    dayReports(d,d),
    viewer.role==='admin' ? punchPromise.then(ps=>availablePhotoIds(ps.map(p=>p.id))) : Promise.resolve(undefined),
  ]);
  const shifts = otherDayShifts ?? weekShifts.filter(s => s.work_date === d);
  const weekPunches = historyPunches.filter(p => p.work_date >= weekFrom);
  const found = extendedReview ? anomaliesFromReads(store?.id ?? null, weekFrom, now.date, staffAll, historyPunches, weekShifts, now.date) : [];
  const punchesByStaff = groupByKey(punches, p => p.staff_id);
  const shiftByStaff = firstByKey(shifts, s => s.staff_id);
  const weekByDay = groupByKey(weekPunches, p => staffDateKey(p.staff_id, p.work_date));
  const requestsByDay = groupByKey(pending, q => staffDateKey(q.staff_id, q.work_date));
  const rows = staff.map((s) => {
    const ps = punchesByStaff.get(s.id) ?? [];
    const sh = shiftByStaff.get(s.id);
    const sum = summarizeDay(ps, { date: d, isPast: d < now.date, now: d === now.date ? now.minute : null, plan: sh ? { start: sh.start_min, end: sh.end_min } : null });
    const w = wageAt(rates.get(s.id) ?? [], d) ?? 0;
    const cost = sum.firstIn !== null ? laborCost(sum.workMin, w) : 0;
    const plan = sh ? planCost({ start: sh.start_min, end: sh.end_min, parts: sh.parts }, w).total : 0;
    const flags: [string, string][] = [];
    if (sh && sum.firstIn !== null && sum.firstIn > sh.start_min) flags.push(['late', `遅刻 ${sum.firstIn - sh.start_min}分`]);
    // 時間帯が分かれたシフトで、途中の時間帯の終わりに退勤し、まだ次の時間帯の前なら「中抜け」（早退にしない）
    const next = sh?.parts && sum.lastOut !== null && d === now.date ? sh.parts.find(([a], i) => i > 0 && Math.abs(sh.parts![i - 1][1] - sum.lastOut!) <= 15 && now.minute < a + 30) : undefined;
    if (next) flags.push(['re', `中抜け（${hm(next[0])}から）`]);
    else if (sh && sum.lastOut !== null && sum.lastOut < sh.end_min - 5) flags.push(['early', `早退 ${sh.end_min - sum.lastOut}分`]);
    if (sh && sum.lastOut !== null && sum.lastOut > sh.end_min + 14) flags.push(['ot', `シフト終了超過 ${sum.lastOut - sh.end_min}分`]);
    if (sum.segments.length > 1) flags.push(['re', `${sum.segments.length}回に分けて勤務`]);
    if (ps.some(isProvisionalOut)) flags.push(['late', '仮退勤・実績未確認']);
    if (d === now.date) {
      const limit = dailyLimit(ps, now.minute, d);
      if (limit.kind !== 'none') flags.push([limit.kind === 'stop' ? 'late' : 'ot', limit.kind === 'stop' ? '8時間：作業終了確認' : '7時間30分：退勤準備']);
    }
    if (d >= OVER8_FROM && sum.workMin > 480) flags.push(['ot', `8時間超（${(sum.workMin / 60).toFixed(1)}h）`]);
    const deviation = shiftDeviation(ps,d,sh?{start:sh.start_min,end:sh.end_min,parts:sh.parts}:null,d===now.date?now.minute:undefined);
    const snapshot = snapshotOf(ps);
    const report = reports?.find(r=>r.staff_id===s.id && r.work_date===d && r.punch_snapshot===snapshot);
    if(deviation.reason!=='none') flags.push(['late',deviationText(deviation)]);
    if(deviation.report!=='none') flags.push(['late',report ? report.status==='reviewed'?'超過報告確認済':'超過報告・確認待ち':deviation.report==='possible'?'休憩・退勤確認':'超過報告未提出']);
    return { s, ps, sh, sum, cost, plan, flags, deviation, report, snapshot };
  }).filter((r) => r.ps.length || r.sh);
  // 直近2週間の退勤漏れ
  const missing: { name: string; date: string }[] = [];
  for (const s of staff) for (let i = 1; i <= 13; i++) {
    const k = addDays(now.date, -i);
    const ps = weekByDay.get(staffDateKey(s.id, k)) ?? [];
    if (ps.length && summarizeDay(ps, { isPast: true, date: k }).state === 'missing') missing.push({ name: s.name, date: k });
  }
  // 同じ人・同じ日の申請は1つにまとめる（出勤・休憩・退勤をまとめて申請できるため）
  const ORDER: PunchKind[] = ['in', 'break_start', 'break_end', 'out'];
  // 申請どおりに直したとき、出勤→休憩開始→休憩終了→退勤 の順番が崩れるなら知らせる（申請は止めない）
  const orderWarn = (key: string, items: typeof pending) => {
    const [sid, date] = [Number(key.split('|')[0]), key.split('|')[1]];
    const order: PunchKind[] = autoBreakDay(date) ? ['in', 'out'] : ['in', 'break_start', 'break_end', 'out'];
    const m = new Map<string, number>();
    for (const p of (weekByDay.get(staffDateKey(sid, date)) ?? [])) if (!m.has(p.kind)) m.set(p.kind, p.minute);
    for (const q of items) { if (q.minute === -1) m.delete(q.kind); else m.set(q.kind, q.minute); }
    const seq = order.filter((k) => m.has(k)).map((k) => m.get(k)!);
    const broken = seq.some((v, i) => i > 0 && v < seq[i - 1]);
    const half = !autoBreakDay(date) && m.has('break_start') !== m.has('break_end');
    return broken || half ? <span className="flag f-late" title="申請どおりに直すと、打刻の順番か休憩の組み合わせがおかしくなります。中身を見てから承認・却下してください">{broken ? '順番に注意' : '休憩が片方だけ'}</span> : null;
  };
  const groups: { key: string; name: string; date: string; ids: number[]; items: typeof pending; reasons: string[] }[] = [];
  for (const q of [...pending].reverse()) {
    const key = `${q.staff_id}|${q.work_date}`;
    let x = groups.find((y) => y.key === key);
    if (!x) groups.push((x = { key, name: q.staff_name, date: q.work_date, ids: [], items: [], reasons: [] }));
    x.ids.push(Number(q.id)); x.items.push(q);
    if (!x.reasons.includes(q.reason)) x.reasons.push(q.reason);
  }
  for (const x of groups) x.items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const totalCost = rows.reduce((a, r) => a + r.cost, 0), totalPlan = rows.reduce((a, r) => a + r.plan, 0);
  const strip = Array.from({ length: 14 }, (_, i) => addDays(now.date, i - 13));

  return (
    <>
      <AttendanceTabs active="day" store={store?.id} />
      <div className="attendance-quick"><Link className="btn" href={`/manage/attendance/month?store=${store?.id}&ym=${d.slice(0,7)}`}>月の実績・人件費予算</Link><Link className="btn ghost" href={`/manage/attendance?store=${store?.id}&d=${d}${extendedReview?'':'&review=1'}`}>{extendedReview?'通常表示に戻す':'詳細自動チェック（過去履歴）'}</Link></div>
      <form className="row attendance-date" style={{ gap: 8, marginBottom: 8 }} action="/manage/attendance">
        <input type="hidden" name="store" value={store?.id} />
        <Link className="btn" href={`/manage/attendance?store=${store?.id}&d=${addDays(d, -1)}`} aria-label="前の日">‹</Link>
        <input className="in" type="date" name="d" defaultValue={d} max={now.date} aria-label="日付" />
        <Link className="btn" href={`/manage/attendance?store=${store?.id}&d=${addDays(d, 1)}`} aria-label="次の日">›</Link>
        <button className="btn" type="submit">表示</button>
        {d !== now.date && <Link className="btn" href={`/manage/attendance?store=${store?.id}&d=${now.date}`}>今日</Link>}
      </form>
      <div className="daystrip attendance-strip">
        {strip.map((k) => <Link key={k} className={k < addDays(now.date, -6) && k !== d ? "attendance-old-day" : undefined} href={`/manage/attendance?store=${store?.id}&d=${k}`} aria-current={k === d ? 'true' : undefined}><b>{Number(k.slice(8))}</b><small>{k === now.date ? '今日' : WD[weekday(k)]}</small></Link>)}
      </div>
      <section className="summary s4 attendance-summary">
        <div className="card"><div className="k">{dateLabel(d)}の実績人件費{d === now.date ? '（現在まで）' : ''}</div><div className="big num">{yen(totalCost)}<small>／予定 {yen(totalPlan)}</small></div></div>
        <div className="card"><div className="k">勤務中・休憩中</div><div className="mid num">{rows.filter((r) => r.sum.state === 'working' || r.sum.state === 'break').length}人</div></div>
        <div className="card"><div className="k">退勤の打刻なし</div><div className={`mid num ${rows.some((r) => r.sum.state === 'missing') ? 'bad-t' : 'ok-t'}`}>{rows.filter((r) => r.sum.state === 'missing').length}件</div></div>
        <div className="card"><div className="k">未出勤</div><div className={`mid num ${rows.some((r) => r.sum.state === 'absent') ? 'warn-t' : 'ok-t'}`}>{rows.filter((r) => r.sum.state === 'absent').length}人</div></div>
      </section>
      {extendedReview && <Findings items={found.filter((f) => f.level !== 'info' || f.date === d)} storeId={store?.id} title="直近2週間の勤怠の自動チェック" />}
      {groups.length > 0 && (
        <>
          <h2 className="sec" style={{ marginTop: 0 }}>打刻修正の申請（{groups.length}件）</h2>
          <div className="grid-wrap" style={{ marginBottom: 16 }}><table className="tbl stack"><tbody>
            {groups.map((g) => (
              <tr key={g.key}>
                <td className="head"><b>{g.name}</b><span className="sub">{dateLabel(g.date)}</span></td>
                <td data-label="修正内容"><span className="cr-list">{reqLabels(g.items, g.date).map(([a, b]) => <span key={a} className="nchip"><b>{a}</b> <span className="num">{b}</span></span>)}{orderWarn(g.key, g.items)}</span></td>
                <td data-label="理由" className="wrap"><span className="sub" style={{ marginLeft: 'auto' }}>{g.reasons.join(' ／ ')}</span></td>
                <td className="acts" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <ActionButton action={decideCorrectionAction.bind(null, g.ids, false)}>却下</ActionButton>{' '}
                  <ActionButton className="btn primary" action={decideCorrectionAction.bind(null, g.ids, true)}>{reqLabels(g.items, g.date).length > 1 ? `${reqLabels(g.items, g.date).length}件まとめて承認` : '承認する'}</ActionButton>
                </td>
              </tr>
            ))}
          </tbody></table></div>
        </>
      )}
      {missing.length > 0 && <div className="banner bad"><span><b>退勤の打刻がない勤務が{missing.length}件あります。</b>　押すとその日に移ります。「直す」で退勤を入れてください：{missing.slice(0, 8).map((x, i) => <span key={i}>{i ? '、' : ''}<Link href={`/manage/attendance?store=${store?.id}&d=${x.date}`}>{x.name} {dateLabel(x.date)}</Link></span>)}{missing.length > 8 ? ' ほか' : ''}</span></div>}
      <div className="chips" style={{ marginBottom: 10 }}>
        {stores.length > 1 && stores.map((s) => <Link key={s.id} className={`btn${s.id === store?.id ? ' primary' : ''}`} href={`/manage/attendance?store=${s.id}&d=${d}`}>{s.name}</Link>)}
      </div>
      <FaceCheckOverview punches={weekPunches} staff={staff} storeId={store?.id} period="直近2週間" />
      {nowBoard && <div style={{ marginBottom: 14 }}><NowWorking initial={nowBoard} /></div>}
      <div className="grid-wrap"><table className="tbl stack attendance-list" style={{ minWidth: 760 }}>
        <thead><tr><th>スタッフ</th><th>予定</th><th>打刻</th><th>休憩</th><th>実働</th><th>状態</th><th>人件費</th><th /></tr></thead>
        <tbody>
          {rows.map(({ s, ps, sh, sum, cost, flags }) => (
            <tr key={s.id}>
              <td className="head"><b>{s.name}</b></td>
              <td data-label="予定" className="num">{sh ? (isSplit(sh.parts) ? <span title="時間帯が分かれたシフト">{partsText(sh.parts, ' ')}</span> : `${hm(sh.start_min)}〜${hm(sh.end_min)}`) : '—'}</td>
              <td data-label="打刻" className="wrap full"><ManagerPunchLog punches={ps} photoIds={photoIds} canView={viewer.role==='admin'} /></td>
              <td data-label="休憩" className={`num${sum.breakMin ? '' : ' hide-sp'}`}>{sum.breakMin ? `${sum.breakMin}分${sum.breakAuto ? '（自動）' : ''}` : '—'}</td>
              <td data-label="実働" className={`num${sum.firstIn !== null ? '' : ' hide-sp'}`}>{sum.firstIn !== null ? `${(sum.workMin / 60).toFixed(1)}h` : '—'}</td>
              <td data-label="状態" className="wrap amt"><span style={{ marginLeft: 'auto' }}><span className={`stt s-${sum.state}`}>{STATE_LABEL[sum.state]}</span>{flags.map(([c, t]) => <span key={t} className={`flag f-${c}`}>{t}</span>)}</span></td>
              <td data-label="人件費" className={`num${cost ? '' : ' hide-sp'}`}>{cost ? yen(cost) : '—'}</td>
              <td className="acts" style={{ textAlign: 'right' }}>
                <EditPunchesButton staffId={s.id} name={s.name} date={d} dateText={dateLabel(d)} punches={ps.map((p) => ({ id: Number(p.id), kind: p.kind, minute: p.minute, via: p.via, original_minute: p.original_minute }))} plan={sh ? { start: sh.start_min, end: sh.end_min } : null}
                  requests={(requestsByDay.get(staffDateKey(s.id, d)) ?? []).map((q) => ({ id: Number(q.id), kind: q.kind, minute: q.minute, reason: q.reason }))} />
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={8} className="sub">この日の予定・打刻はありません</td></tr>}
        </tbody>
      </table></div>
      {staff.some((s) => !rows.some((r) => r.s.id === s.id)) && (
        <div className="card" style={{ marginTop: 12 }}>
          <b>予定にない人の勤務を入れる</b>
          <p className="sub" style={{ margin: '4px 0 8px' }}>{dateLabel(d)}にシフトがなく打刻もない人の勤務を、管理者が入れます。</p>
          <AddAttendance staff={staff.filter((s) => !rows.some((r) => r.s.id === s.id)).map((s) => ({ id: s.id, name: s.name }))} date={d} dateText={dateLabel(d)} />
        </div>
      )}
      {rows.filter(r=>r.deviation.reason!=='none'||r.deviation.report!=='none').map(r=><section className="card" key={r.s.id}>
        <b>{r.s.name}　{deviationText(r.deviation)}</b>
        <p>シフト内 {r.deviation.insideMin}分／シフト外 {r.deviation.outsideMin}分／実績 {r.deviation.actualMin}分{r.deviation.uncertain?'（未確認・参考）':''}</p>
        {r.deviation.report!=='none' && <p className="bad-t">{r.report?.status==='reviewed'?'超過勤務報告：確認済み':r.report?.status==='submitted'?'超過勤務報告：確認待ち':r.deviation.report==='possible'?'実際の休憩・退勤を確認':'超過勤務報告：未提出'}</p>}
        {r.report && <p>報告理由：{r.report.reason}／作業内容：{r.report.work_details}／実休憩：{r.report.actual_break_min}分</p>}
        {r.report?.status==='submitted' && <WorkdayReportForm date={d} snapshot={r.snapshot} staffId={r.s.id}/>}
      </section>)}
      <p className="sub" style={{ marginTop: 12 }}>「直す」で管理者が打刻を直接直せます（スタッフからの修正申請の承認でも直ります）。直した打刻は「修正済み」と表示され、触れると修正前の時刻と理由を確認できます。</p>
    </>
  );
}
