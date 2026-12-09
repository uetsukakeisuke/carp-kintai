import Link from '@/components/IntentLink';
import { requireUser } from '@/lib/auth';
import { listStaff, listStores, publishedShifts } from '@/lib/data';
import { sql } from '@/lib/db';
import { jstParts, daysInMonth, ymd, weekday, WD, hshort, dateLabel, hm } from '@/lib/time';
import { Timeline } from '@/components/Timeline';
import { partsText, isSplit } from '@/lib/shift-parts';
import { listSlots, listNotices, slotsReady, unseenNotices } from '@/lib/slots';
import { assignSlots, byStaff, canSelfEdit, deadlineText } from '@/lib/slot-rules';
import { Notices, DaySlots, MyShiftEdit, SeenMarker } from './SelfShift';

export default async function AllShiftsPage({ searchParams }: { searchParams: Promise<{ ym?: string; d?: string; store?: string }> }) {
  const u = await requireUser();
  const sp = await searchParams;
  const now = jstParts().date;
  const stores = await listStores();
  const storeId = Number(sp.store) || u.store_id || stores[0]?.id;
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? '') ? sp.ym! : now.slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const nd = daysInMonth(y, m), from = ymd(y, m, 1), to = ymd(y, m, nd);
  const own = storeId === u.store_id; // 自分の店舗だけ、入る・変える・やめるができる
  const [rows, staff, [period], ready, slots, notices, unseen, [seen]] = await Promise.all([
    publishedShifts(from, to, { storeId }),
    listStaff({ storeId }),
    sql<{ status: string }[]>`select status from shift_periods where store_id = ${storeId} and year = ${y} and month = ${m}`,
    slotsReady(),
    listSlots(storeId, from, to),
    own ? listNotices(storeId, u.id) : Promise.resolve([]),
    own ? unseenNotices(u.id, storeId) : Promise.resolve(0),
    sql<{ at: Date | null }[]>`select (to_jsonb(s)->>'notice_seen_at')::timestamptz as at from staff s where id = ${u.id}`,
  ]);
  const seenAt = seen?.at ? new Date(seen.at).getTime() : 0;
  // 同じ枠のお知らせは新しい1件だけ。埋まった・なくなった枠は、まだ見ていないときだけ出す
  const noticeView = notices
    .map((n) => ({ id: n.id, slotId: n.slot_id, date: n.work_date, start: n.start_min, end: n.end_min, label: n.label, open: n.open, mine: n.mine, late: !canSelfEdit(n.work_date, n.start_min), isNew: !n.mine && new Date(n.created_at).getTime() > seenAt }))
    .filter((n, i, a) => a.findIndex((x) => (x.slotId ?? -x.id) === (n.slotId ?? -n.id)) === i) // 枠のある空きは枠ごとに1件
    .filter((n) => (n.open ?? 0) > 0 || n.isNew)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
  const open = !!period && period.status !== 'draft'; // 公開済みの月だけ、自分で変えられる
  // 日を選んでいないとき：今日（その月なら）。今日に枠がなく、空きのある枠があればその最初の日
  const firstOpen = slots.find((x) => x.work_date >= now)?.work_date;
  const sel = sp.d && sp.d.startsWith(ym) ? sp.d
    : now.startsWith(ym) ? (slots.some((x) => x.work_date === now) || !firstOpen ? now : firstOpen)
    : firstOpen ?? from;
  const name = (id: number) => staff.find((s) => s.id === id)?.name ?? '（他店舗）';
  const dayRows = rows.filter((r) => r.work_date === sel).map((r) => ({ id: r.staff_id, name: name(r.staff_id), start: r.start_min, end: r.end_min, parts: r.parts }));
  const mine = rows.filter((r) => r.staff_id === u.id);
  const editable = ready && own && open;
  // 日ごとに、シフトを枠へ割り当てる（同じ時間の枠が2つあっても、1人は1枠にだけ数える）
  const asgCache = new Map<string, { count: Record<number, number>; mine: number[] }>();
  const asgOf = (d: string) => {
    let a = asgCache.get(d);
    if (!a) {
      const day = byStaff(rows.filter((r) => r.work_date === d));
      const r = assignSlots(slots.filter((x) => x.work_date === d), day.map((x) => ({ start: x.start_min, end: x.end_min, parts: x.parts })));
      const i = day.findIndex((x) => x.staff_id === u.id);
      a = { count: r.count, mine: i >= 0 ? r.of[i] : [] };
      asgCache.set(d, a);
    }
    return a;
  };
  const meSel = rows.find((r) => r.staff_id === u.id && r.work_date === sel);
  const daySlots = slots.filter((x) => x.work_date === sel).map((x) => ({
    id: x.id, start: x.start_min, end: x.end_min, label: x.label, capacity: x.capacity, filled: asgOf(sel).count[x.id] ?? 0,
    meIn: asgOf(sel).mine.includes(x.id),
    late: !canSelfEdit(x.work_date, x.start_min), // 開始の12時間前を過ぎた枠には自分では入れない
  }));
  // 枠ごとの空き（月全体）。日付の帯の「空き」印と、上の「空きのある枠」に使う
  // 公開前の月は希望の段階（先着ではない）なので「空き」は出さない
  const openSlots = !open ? [] : slots.map((x) => ({ x, open: x.capacity - (asgOf(x.work_date).count[x.id] ?? 0) }))
    .filter((o) => o.open > 0 && o.x.work_date >= now && canSelfEdit(o.x.work_date, o.x.start_min));
  const openOn = (d: string) => openSlots.filter((o) => o.x.work_date === d).reduce((a, o) => a + o.open, 0);
  const slotDays = new Set(slots.map((x) => x.work_date));
  // 自分の出勤の日の、その日に入っている枠の名前（例：出荷）
  const labelOf = (d: string) => [...new Set(slots.filter((x) => x.work_date === d && x.label && asgOf(d).mine.includes(x.id)).map((x) => x.label))].join('・');
  const q = (o: Record<string, string>) => '?' + new URLSearchParams({ ym, store: String(storeId), ...o }).toString();
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;

  return (
    <div>
      <div className="narrow">
        <div className="calnav">
          <Link className="btn" href={`/me/shifts${q({ ym: prev })}`} aria-label="前の月">‹ 前月</Link>
          <h2>{y}年{m}月</h2>
          <Link className="btn" href={`/me/shifts${q({ ym: next })}`} aria-label="次の月">翌月 ›</Link>
        </div>
        {stores.length > 1 && <div className="chips" style={{ marginBottom: 10 }}>{stores.map((s) => <Link key={s.id} className={`btn${s.id === storeId ? ' primary' : ''}`} href={`/me/shifts?ym=${ym}&store=${s.id}`}>{s.name}</Link>)}</div>}
        {own && <SeenMarker unseen={unseen} />}
        {own && <Notices myDates={mine.map((r) => r.work_date)} items={noticeView} />}
        {!rows.length && !slots.length ? (
          <div className="empty"><b>{m}月のシフトはまだ公開されていません</b>店長がシフトを確定すると、ここで全員のシフトを見られます。</div>
        ) : (
          <>
            {period?.status === 'changed' && <div className="banner warn"><span>店長がシフトを調整中です。公開されるとここに反映されます。</span></div>}
            {!open && slots.length > 0 && <div className="banner"><span>{m}月の勤務枠です。いまは<Link href={`/me/hopes?ym=${ym}`}>シフト希望の画面</Link>で枠を押して希望を出してください（先着ではなく、締切のあとに店長が決めます）。シフトが公開されたあとは、ここで空きのある枠に「入る」「変更」「やめる」ができます。</span></div>}
            {openSlots.length > 0 && (
              <div className="card oslots">
                <div className="row" style={{ marginBottom: 6 }}><b>空きのある勤務枠</b><span className="sub">{openSlots.length}件</span></div>
                <div className="oslot-list">
                  {openSlots.slice(0, 12).map(({ x, open: n }) => (
                    <Link key={x.id} href={`/me/shifts${q({ d: x.work_date })}`} scroll={false} className={`oslot${x.work_date === sel ? ' on' : ''}`}>
                      <b>{dateLabel(x.work_date)}</b>
                      <span className="num">{hm(x.start_min)}〜{hm(x.end_min)}</span>
                      {x.label && <span className="nchip">{x.label}</span>}
                      <span className="oslot-n">空き{n}人</span>
                    </Link>
                  ))}
                </div>
                {openSlots.length > 12 && <p className="sub" style={{ margin: '6px 0 0' }}>ほか{openSlots.length - 12}件は、下の日付を押すと見られます</p>}
              </div>
            )}
            <div className="daystrip">
              {Array.from({ length: nd }, (_, i) => ymd(y, m, i + 1)).map((k) => (
                <Link key={k} href={`/me/shifts${q({ d: k })}`} scroll={false} aria-current={k === sel ? 'true' : undefined}>
                  <b style={{ color: weekday(k) === 0 ? 'var(--sun)' : weekday(k) === 6 ? 'var(--sat)' : undefined }}>{Number(k.slice(8))}</b>
                  <small>{WD[weekday(k)]}</small>
                  <small style={{ color: 'var(--ok)', height: 14 }}>{mine.some((r) => r.work_date === k) ? '出勤' : ''}</small>
                  <small className={openOn(k) ? 'ds-open' : 'ds-slot'}>{openOn(k) ? `空${openOn(k)}` : slotDays.has(k) ? '枠' : ''}</small>
                </Link>
              ))}
            </div>
            <div className="card"><div className="row" style={{ marginBottom: 8 }}><b>{dateLabel(sel)} に出勤する人</b><span className="sub">{dayRows.length}人</span></div>
              <Timeline rows={dayRows} meId={u.id} />
              <DaySlots slots={daySlots} canAdd={editable && !meSel} before={!open} />
              {!daySlots.length && slots.length > 0 && <p className="sub" style={{ margin: '8px 0 0' }}>この日の勤務枠はありません。「空」「枠」の印がある日を押すと見られます。</p>}</div>
            <h2 className="sec">自分の{m}月の出勤（{mine.length}日）</h2>
            <div className="grid-wrap"><table className="tbl"><tbody>
              {mine.map((r) => {
                const t = isSplit(r.parts) ? partsText(r.parts) : `${hm(r.start_min)}〜${hm(r.end_min)}`, lb = labelOf(r.work_date);
                return (
                  <tr key={r.work_date}>
                    <td>{dateLabel(r.work_date)}{lb && <> <span className="nchip">{lb}</span></>}</td>
                    <td className="num" style={{ textAlign: 'right' }}>{t}
                      {editable && canSelfEdit(r.work_date, r.start_min) && <MyShiftEdit date={r.work_date} start={r.start_min} end={r.end_min} label={t} until={deadlineText(r.work_date, r.start_min)} />}</td>
                  </tr>
                );
              })}
              {!mine.length && <tr><td className="sub">出勤予定はありません</td></tr>}
            </tbody></table></div>
            {rows.length > 0 && <h2 className="sec">月間一覧</h2>}
          </>
        )}
      </div>
      {rows.length > 0 && (
        <div className="grid-wrap" style={{ maxHeight: '70vh' }}>
          <table className="sgrid">
            <thead><tr><th className="sc">スタッフ</th>{Array.from({ length: nd }, (_, i) => { const k = ymd(y, m, i + 1), w = weekday(k); return <th key={k} className={`dh${w === 6 ? ' sat' : w === 0 ? ' sun' : ''}`}><b>{i + 1}</b><small>{WD[w]}</small></th>; })}</tr></thead>
            <tbody>
              {staff.map((s) => (
                <tr key={s.id} style={s.id === u.id ? { outline: '2px solid var(--ok)', outlineOffset: -2 } : undefined}>
                  <th className="sc staffc"><b>{s.name}{s.id === u.id ? '（自分）' : ''}</b></th>
                  {Array.from({ length: nd }, (_, i) => { const k = ymd(y, m, i + 1); const r = rows.find((x) => x.staff_id === s.id && x.work_date === k); return <td key={k} className="c" style={{ height: 40 }}>{r && <span className="chip" title={isSplit(r.parts) ? partsText(r.parts) : undefined} style={{ margin: '6px 4px', background: s.id === u.id ? 'var(--ok)' : undefined, outline: isSplit(r.parts) ? '1.5px dashed var(--accent)' : undefined }}>{hshort(r.start_min)}-{hshort(r.end_min)}</span>}</td>; })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="sub" style={{ marginTop: 12 }}>スタッフ画面では時給や人件費は表示されません。
        {editable ? '自分のシフトは、開始の12時間前まで「変更」「やめる」で変えられます（始まりも終わりも早めたり遅らせたりできます。新しく入る時間は空きのある枠の中だけ）。過ぎたら店長に連絡してください。' : 'シフトの変更は店長に連絡してください。'}</p>
    </div>
  );
}
