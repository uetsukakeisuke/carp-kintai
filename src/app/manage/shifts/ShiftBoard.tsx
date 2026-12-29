'use client';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { saveShiftAction, saveBulkShiftAction, deleteShiftAction, publishAction } from '@/app/actions';
import { planCost, wageAt, minWageAt, type WageRate, type MinWage } from '@/lib/calc';
import { useToast } from '@/components/Toast';
import { call } from '@/lib/call';
import { AutoDraft } from './AutoDraft';
import { ShiftImport } from './ShiftImport';
import { partsOf, partsText, gapsOf, isSplit, type Part } from '@/lib/shift-parts';
import { periodsOf, periodsLabel } from '@/lib/periods';
import type { Window } from '@/lib/forecast';
import { assignSlots, type Slot } from '@/lib/slot-rules';
import { shiftDragMoved, shiftDragRange } from '@/lib/shift-drag';

type Cell = { staff_id: number; work_date: string; start_min: number; end_min: number; parts?: Part[] | null };
type Sh = { s: number; e: number; parts?: Part[] | null };
type Staff = { id: number; name: string; employment: string; transport: number; monthly?: boolean };
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const PATTERNS = [{ n: '早番', s: 540, e: 900 }, { n: '中番', s: 660, e: 1020 }, { n: '遅番', s: 1020, e: 1320 }, { n: 'ラスト', s: 1080, e: 1440 }, { n: '通し', s: 600, e: 1140 }, { n: 'ランチ', s: 660, e: 900 }];
const TIMES: number[] = []; for (let x = 360; x <= 1740; x += 15) TIMES.push(x);
const hm = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
const hs = (x: number) => (x % 60 ? hm(x) : String(x / 60));
const yen = (n: number) => '¥' + Math.round(n).toLocaleString('ja-JP');
const man = (n: number) => Math.round(n).toLocaleString('ja-JP');
const man1 = (n: number) => (n / 10000).toFixed(1); // 万円（小数1桁）
const TL_S = 8 * 60, TL_E = 26 * 60; // 日ごとのバーの範囲（8時〜翌2時）
const pct = (m: number) => ((Math.min(Math.max(m, TL_S), TL_E) - TL_S) / (TL_E - TL_S)) * 100;
type View = 'day' | 'week' | 'month';
/** シフトの時間帯が、希望の時間帯の中に収まっているか（授業のコマで出した希望は、コマの中だけ） */
const within = (sh: { s: number; e: number; parts?: Part[] | null }, h: { s: number; e: number; parts?: Part[] | null }) =>
  partsOf({ start: sh.s, end: sh.e, parts: sh.parts }).every(([a, b]) => partsOf({ start: h.s, end: h.e, parts: h.parts }).some(([x, y]) => a >= x && b <= y));
/** 希望の表示（コマで選んだ日は「1・2限」、時間帯なら「8:45〜10:15・…」） */
const hopeText = (h: { s: number; e: number; parts?: Part[] | null }) => {
  const ns = periodsOf(h.parts);
  return ns ? `${periodsLabel(ns)}（${partsText(h.parts!)}）` : h.parts && h.parts.length > 1 ? partsText(h.parts) : `${hm(h.s)}〜${hm(h.e)}`;
};
/** 時間帯つきのシフト（スマレジから取り込んだもの）を、時間帯のまま保存するか（開始・終了が元の時間帯の端と同じとき） */
const keepParts = (x: { s: number; e: number; parts?: Part[] | null }) => !!x.parts && x.parts.length > 0 && x.parts[0][0] === x.s && x.parts[x.parts.length - 1][1] === x.e;

export function ShiftBoard(p: {
  store: { id: number; name: string; budget: number[] }; year: number; month: number; today: string; status: string;
  staff: Staff[]; rates: Record<string, WageRate[]>; minWages: MinWage[]; drafts: Cell[]; hopes: Cell[]; submitted: number[]; budgets: { work_date: string; amount: number }[]; slots?: Slot[];
}) {
  const router = useRouter();
  const [toast, toastNode] = useToast();
  const [pending, start] = useTransition();
  const nd = new Date(p.year, p.month, 0).getDate();
  const key = (d: number) => `${p.year}-${String(p.month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const wd = (d: number) => new Date(p.year, p.month - 1, d).getDay();
  const [shifts, setShifts] = useState<Record<string, Sh>>(() => Object.fromEntries(p.drafts.map((c) => [`${c.staff_id}|${c.work_date}`, { s: c.start_min, e: c.end_min, parts: c.parts ?? null }])));
  const [status, setStatus] = useState(p.status);
  const hopes = useMemo(() => Object.fromEntries(p.hopes.map((c) => [`${c.staff_id}|${c.work_date}`, { s: c.start_min, e: c.end_min, parts: c.parts ?? null } as Sh])), [p.hopes]);
  const [ed, setEd] = useState<{ staffId: number; d: number; s: number; e: number; had: boolean; parts?: Part[] | null } | null>(null);
  const [confirm, setConfirm] = useState(false);
  // PC は通常のセルを直接操作。タッチ端末だけはタップ選択を補助する。
  const [tapMode, setTapMode] = useState(false);
  const press = useRef<{ pointerId: number; staffId: number; day: number; x: number; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [bulk, setBulk] = useState<{ staffId: number; days: number[]; anchor: number } | null>(null);
  const [bulkEd, setBulkEd] = useState<{ s: number; e: number } | null>(null);
  const [bulkError, setBulkError] = useState('');
  const clearBulk = () => { setBulk(null); setBulkError(''); };
  const endBulk = () => { setTapMode(false); clearBulk(); };
  useEffect(() => {
    if ((!bulk && !bulkError && !tapMode) || bulkEd) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (press.current) suppressClick.current = true;
        press.current = null; setDragging(false);
        setBulk(null); setBulkError(''); setTapMode(false);
      }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [bulk, bulkEd, bulkError, tapMode]);
  const [view, setView] = useState<View>('month');
  const todayInMonth = p.today.startsWith(`${p.year}-${String(p.month).padStart(2, '0')}-`);
  const todayD = todayInMonth ? Number(p.today.slice(8)) : 1;
  const [sel, setSel] = useState(todayD);
  useEffect(() => {
    // スマホは「日ごと」表示から始める（前回の選択を覚えておく）
    let v: string | null = null;
    try { v = localStorage.getItem(window.innerWidth < 761 ? 'kintai-shift-view-mobile-v2' : 'kintai-shift-view'); } catch {}
    setView(v === 'day' || v === 'week' || v === 'month' ? v : window.innerWidth < 761 ? 'day' : 'month');
    setSel(todayD);
  }, [p.year, p.month, todayD]);
  useEffect(() => {
    // 選んだ日を日付の帯の中央に寄せる（ページ全体はスクロールさせない）
    const el = document.getElementById(`ds-${sel}`), box = el?.parentElement;
    if (el && box) box.scrollTo({ left: box.scrollLeft + el.getBoundingClientRect().left - box.getBoundingClientRect().left - box.clientWidth / 2 + el.clientWidth / 2, behavior: 'auto' });
  }, [sel, view]);
  useEffect(() => {
    if (!pending) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);
  const changeView = (v: View) => { if (v === 'day') endBulk(); setView(v); try { localStorage.setItem(window.innerWidth < 761 ? 'kintai-shift-view-mobile-v2' : 'kintai-shift-view', v); } catch {} };
  const showDay = (d: number) => { setSel(d); changeView('day'); };
  const days = Array.from({ length: nd }, (_, i) => i + 1);

  const rate = (id: number, date: string) => wageAt(p.rates[id] ?? [], date) ?? 0;
  /** 月の途中で時給が変わる人は「¥1,300→¥1,350（12日〜）」と出す */
  const wageLabel = (id: number) => {
    const first = rate(id, key(1)), last = rate(id, key(nd));
    if (first === last) return yen(first);
    const change = (p.rates[id] ?? []).find((r) => r.effective_from > key(1) && r.effective_from <= key(nd));
    return `${yen(first)}→${yen(last)}${change ? `（${Number(change.effective_from.slice(8, 10))}日〜）` : ''}`;
  };
  const budgetOf = (d: number) => { const o = p.budgets.find((b) => b.work_date === key(d)); if (o) return o.amount; const w = wd(d); return w === 0 || w === 6 ? p.store.budget[2] : w === 5 ? p.store.budget[1] : p.store.budget[0]; };
  const costOf = (st: Staff, d: number, sh: Sh) => planCost({ start: sh.s, end: sh.e, parts: sh.parts }, rate(st.id, key(d)));
  const get = (id: number, d: number) => shifts[`${id}|${key(d)}`];
  const submittedSet = new Set(p.submitted);
  const mismatch = (id: number, d: number) => { const sh = get(id, d); if (!sh) return false; const h = hopes[`${id}|${key(d)}`]; if (!h) return submittedSet.has(id); return !within(sh, h); };

  const totals = useMemo(() => {
    const dayCost = Array(nd + 1).fill(0), dayN = Array(nd + 1).fill(0), staffCost: Record<number, { c: number; w: number }> = {};
    let cost = 0, work = 0;
    for (const st of p.staff) {
      staffCost[st.id] = { c: 0, w: 0 };
      for (let d = 1; d <= nd; d++) {
        const sh = get(st.id, d); if (!sh) continue;
        const r = costOf(st, d, sh);
        dayCost[d] += r.total; dayN[d]++; staffCost[st.id].c += r.total; staffCost[st.id].w += r.workMin; cost += r.total; work += r.workMin;
      }
    }
    return { dayCost, dayN, staffCost, cost, work };
  }, [shifts, p.staff, p.rates]); // eslint-disable-line
  // 勤務枠ごとの埋まり具合（いま画面にあるシフトで数える）
  const slotState = useMemo(() => {
    const by: Record<number, { slot: Slot; n: number }[]> = {};
    const ids = [...p.staff].sort((a, b) => a.id - b.id); // 割り当ての順番はスタッフの番号順（スタッフ画面と同じ）
    for (const d of new Set((p.slots ?? []).map((x) => Number(x.work_date.slice(8, 10))))) {
      const ds = (p.slots ?? []).filter((x) => Number(x.work_date.slice(8, 10)) === d);
      const ranges = ids.map((st) => get(st.id, d)).filter((x): x is Sh => !!x).map((x) => ({ start: x.s, end: x.e, parts: x.parts ?? null }));
      const c = assignSlots(ds, ranges).count;
      by[d] = ds.map((slot) => ({ slot, n: c[slot.id] ?? 0 }));
    }
    return by;
  }, [shifts, p.slots, p.staff]); // eslint-disable-line
  const shortOf = (d: number) => (slotState[d] ?? []).reduce((a, x) => a + Math.max(0, x.slot.capacity - x.n), 0);
  const slotTitle = (d: number) => (slotState[d] ?? []).map((x) => `${x.slot.label ? x.slot.label + ' ' : ''}${hm(x.slot.start_min)}〜${hm(x.slot.end_min)}　${x.n}/${x.slot.capacity}人`).join('\n');
  /** 表の下の「勤務枠」の1マス：足りない人数、埋まっていれば ✓、枠がなければ空 */
  const slotCell = (d: number) => {
    const xs = slotState[d]; if (!xs?.length) return { cls: ' zero', text: '' };
    const sh = shortOf(d);
    return sh ? { cls: ' over', text: `−${sh}` } : { cls: ' under', text: '✓' };
  };
  const hasSlots = (p.slots ?? []).length > 0;
  const { budget, filledBudget, overDays, mis, filled, pace, lowWage } = useMemo(() => {
    let budget = 0, filledBudget = 0, overDays = 0, mis = 0, filled = 0;
    for (let d = 1; d <= nd; d++) { budget += budgetOf(d); if (totals.dayCost[d] > 0) { filled++; filledBudget += budgetOf(d); } if (totals.dayCost[d] > budgetOf(d)) overDays++; }
    for (const st of p.staff) for (let d = 1; d <= nd; d++) if (mismatch(st.id, d)) mis++;
    const pace = filledBudget ? totals.cost / filledBudget : 0;
    const lowWage = p.staff.filter((st) => !st.monthly && (rate(st.id, key(1)) < minWageAt(p.minWages, key(1)) || rate(st.id, key(nd)) < minWageAt(p.minWages, key(nd))));
    return { budget, filledBudget, overDays, mis, filled, pace, lowWage };
  }, [totals, shifts, hopes, p.staff, p.rates, p.minWages, p.budgets, p.store.budget, p.year, p.month]); // eslint-disable-line


  const open = (staffId: number, d: number) => {
    const cur = get(staffId, d), h = hopes[`${staffId}|${key(d)}`];
    // シフトがまだない日は、希望（授業のコマで選んだ日はそのコマ）を初めの値にする
    setEd({ staffId, d, s: cur?.s ?? h?.s ?? 600, e: cur?.e ?? h?.e ?? 1020, had: !!cur, parts: cur ? cur.parts ?? null : h?.parts ?? null });
  };
  const selected = (id: number, d: number) => bulk?.staffId === id && bulk.days.includes(d);
  // 範囲に既存シフトが1つでもあれば範囲全体を選択しない（誤上書き防止）。
  const rangeOf = (staffId: number, from: number, to: number) => {
    const r = shiftDragRange({ staffId, day: from }, { staffId, day: to }, nd, (id, day) => !!get(id, day));
    return r.ok ? r.days : null;
  };
  type Gesture = NonNullable<typeof press.current>;
  const dragTo = (e: React.PointerEvent<HTMLButtonElement>, g: Gesture) => {
    const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLButtonElement>('button[data-shift-cell]');
    const staffId = Number(cell?.dataset.shiftStaff), d = Number(cell?.dataset.shiftDay);
    const range = shiftDragRange({ staffId: g.staffId, day: g.day }, cell ? { staffId, day: d } : null, nd, (id, day) => !!get(id, day));
    if (!range.ok) {
      setBulk(null);
      setBulkError(range.error === 'row' ? '同じスタッフの行の空白日をドラッグしてください。' : '範囲に登録済みのシフトがあります。空いている日だけを選んでください。');
      return;
    }
    setBulkError('');
    setBulk({ staffId, days: range.days, anchor: g.day });
  };
  const beginDrag = (e: React.PointerEvent<HTMLButtonElement>, staffId: number, d: number) => {
    suppressClick.current = false;
    if (pending || e.pointerType !== 'mouse' || e.button !== 0 || tapMode || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    press.current = { pointerId: e.pointerId, staffId, day: d, x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const g = press.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (!g.moved && !shiftDragMoved(g.x, g.y, e.clientX, e.clientY)) return;
    if (!g.moved) setDragging(true);
    g.moved = true;
    suppressClick.current = true;
    dragTo(e, g);
  };
  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const g = press.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (g.moved) { suppressClick.current = true; dragTo(e, g); }
    press.current = null;
    setDragging(false);
  };
  const cancelDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (press.current?.pointerId !== e.pointerId) return;
    suppressClick.current = true;
    press.current = null;
    setDragging(false);
    clearBulk();
  };
  const clickCell = (e: React.MouseEvent<HTMLButtonElement>, staffId: number, d: number) => {
    // ドラッグ終了時にもクリックが発生するブラウザがあるため、個別編集を開かない。
    if (suppressClick.current && e.detail !== 0) { suppressClick.current = false; return; }
    if (pending) return;
    if (!tapMode && !e.ctrlKey && !e.metaKey && !e.shiftKey) { clearBulk(); open(staffId, d); return; }
    setBulkError('');
    if (get(staffId, d)) { setBulkError('登録済みのシフトは一括追加できません。通常の編集で変更してください。'); return; }
    if (bulk && bulk.staffId !== staffId) { setBulkError('同じスタッフの日付を選んでください。別のスタッフを選ぶには選択を解除してください。'); return; }
    if (e.shiftKey && bulk) {
      const range = rangeOf(staffId, bulk.anchor, d);
      if (!range) { setBulkError('範囲に登録済みのシフトがあります。空いている日だけを選んでください。'); return; }
      setBulk({ ...bulk, days: [...new Set([...bulk.days, ...range])].sort((a, b) => a - b) });
    } else {
      const next = selected(staffId, d) ? bulk!.days.filter(x => x !== d) : [...(bulk?.days ?? []), d].sort((a, b) => a - b);
      setBulk(next.length ? { staffId, days: next, anchor: d } : null);
    }
  };
  const toggleTapMode = () => {
    if (tapMode) { endBulk(); return; }
    setTapMode(true);
    if (view === 'day' || (view === 'month' && window.innerWidth < 761)) changeView('week');
  };
  const cellEvents = (staffId: number, d: number) => ({
    'data-shift-cell': '',
    'data-shift-staff': staffId,
    'data-shift-day': d,
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => beginDrag(e, staffId, d),
    onPointerMove: moveDrag, onPointerUp: finishDrag, onPointerCancel: cancelDrag, onLostPointerCapture: cancelDrag,
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => clickCell(e, staffId, d),
    onDragStart: (e: React.DragEvent<HTMLButtonElement>) => e.preventDefault(),
    'aria-pressed': tapMode || bulk ? selected(staffId, d) : undefined,
  });
  const saveBulk = () => {
    if (!bulk || !bulkEd || pending || bulk.days.length < 2 || bulkEd.e <= bulkEd.s) return;
    const { staffId, days: selectedDays } = bulk, { s, e } = bulkEd;
    setBulkError('');
    start(async () => {
      const r = await call(() => saveBulkShiftAction(p.store.id, staffId, selectedDays.map(key), s, e));
      if (!r.ok) { setBulkError(r.error); toast(r.error); return; }
      setShifts(x => { const next = { ...x }; for (const d of selectedDays) next[`${staffId}|${key(d)}`] = { s, e, parts: null }; return next; });
      setBulkEd(null); endBulk();
      toast(r.message ?? '一括保存しました');
      router.refresh();
    });
  };
  const save = (del = false) => {
    if (!ed) return;
    const { staffId, d, s, e } = ed;
    // 分割シフトは、開始・終了を変えなければ分割のまま（変えたら続いたシフトになる）
    const parts = keepParts(ed) ? ed.parts! : null;
    const k = `${staffId}|${key(d)}`, before = shifts[k];
    setShifts((x) => { const n = { ...x }; if (del) delete n[k]; else n[k] = { s, e, parts }; return n; });
    // 公開済みの月は、1マスの変更はそのまま公開中のシフトに入る（「変更を公開」は要らない）
    setEd(null);
    start(async () => {
      const r = await call(() => (del ? deleteShiftAction(p.store.id, staffId, key(d)) : saveShiftAction(p.store.id, staffId, key(d), s, e, parts)));
      if (r.ok && r.message) toast(r.message);
      if (!r.ok) { toast(r.error); setShifts((x) => { const n = { ...x }; if (before) n[k] = before; else delete n[k]; return n; }); }
    });
  };
  const publish = () => start(async () => {
    const r = await call(() => publishAction(p.store.id, p.year, p.month));
    setConfirm(false);
    if (r.ok) { setStatus('published'); toast(r.message ?? '公開しました'); } else toast(r.error);
  });

  // 自動で作った下書きを画面にも反映する
  const names = useMemo(() => Object.fromEntries(p.staff.map((s) => [s.id, s.name])), [p.staff]);
  const addAuto = (ws: Window[]) => {
    if (!ws.length) return;
    setShifts((x) => { const n = { ...x }; for (const w of ws) n[`${w.staffId}|${w.date}`] = { s: w.s, e: w.e, parts: w.parts ?? null }; return n; });
    if (status === 'published') setStatus('changed');
  };
  const removeAuto = (ws: Window[]) => {
    if (!ws.length) return;
    setShifts((x) => { const n = { ...x }; for (const w of ws) delete n[`${w.staffId}|${w.date}`]; return n; });
    if (status === 'published') setStatus('changed');
  };
  const importer = <ShiftImport storeId={p.store.id} year={p.year} month={p.month} />;
  const auto = (compact?: boolean) => <AutoDraft storeId={p.store.id} year={p.year} month={p.month} names={names} onAdded={addAuto} onRemoved={removeAuto} compact={compact} />;

  const ratio = budget ? totals.cost / budget : 0;
  const publishBtn = status !== 'published'
    ? <button className="btn primary" onClick={() => setConfirm(true)} disabled={pending}>{status === 'draft' ? 'シフトを確定・公開' : '変更を公開'}</button>
    : <button className="btn" disabled>公開済み</button>;
  const pill = status === 'draft' ? <span className="pill draft">下書き（スタッフには非公開）</span> : status === 'published' ? <span className="pill conf">確定・公開済み</span> : <span className="pill changed">変更あり（未公開）</span>;

  return (
    <>
      {lowWage.length > 0 && <div className="banner warn"><span><b>{lowWage.map((s) => s.name).join('、')} の時給が最低賃金を下回っています。</b>　予定人件費もこの時給で計算しています。</span><a className="btn" href="/manage/staff">時給を見直す</a></div>}
      {/* PC：数字のまとめ */}
      <section className="summary ssum only-pc" style={{ gridTemplateColumns: 'minmax(0,2.2fr) repeat(3,minmax(0,1fr)) auto' }} aria-label="人件費のサマリー">
        <div className="card">
          <div className="k">{p.month}月の予定人件費（下書き含む・リアルタイム）</div>
          <div className="big num">{yen(totals.cost)}<small>／予算 {yen(budget)}</small></div>
          <div className={`budgetbar${ratio > 1 ? ' over' : ''}`}><i style={{ width: `${Math.min(ratio, 1) * 100}%` }} /></div>
          <div className="row sub" style={{ justifyContent: 'space-between', marginTop: 4 }}><span>入力済み {filled}日／{nd}日</span><span>予算残 <b className="num">{yen(budget - totals.cost)}</b></span></div>
        </div>
        <div className="card"><div className="k">入力済の日の予算比</div><div className={`mid num ${pace > 1 ? 'bad-t' : pace > .95 ? 'warn-t' : 'ok-t'}`}>{(pace * 100).toFixed(1)}%</div><div className="sub">月予算比 {(ratio * 100).toFixed(1)}%</div></div>
        <div className="card"><div className="k">予算超過の日</div><div className={`mid num ${overDays ? 'bad-t' : 'ok-t'}`}>{overDays}日</div></div>
        <div className="card"><div className="k">総労働時間</div><div className="mid num">{(totals.work / 60).toFixed(1)}h</div><div className="sub">希望外 {mis}件</div></div>
        <div className="card" style={{ display: 'grid', gap: 8, alignContent: 'center' }}>{pill}
          <span className={`savestate${pending ? '' : ' ok'}`} aria-live="polite">{pending ? '保存中…' : '✓ 入力はすべて保存済み'}</span>
          {publishBtn}</div>
      </section>
      <div className={`legend shift-legend${view === 'day' ? ' shift-legend-day' : ''}`}>
        <span className="shift-key"><i className="sw hope" />出勤希望</span><span className="shift-key"><i className="sw shift" />シフト</span><span className="shift-key"><i className="sw warnb" />希望とずれている</span>
        <span className="legend-tools only-pc">{auto()}{importer}</span>
        <div className="shift-today-controls">{todayInMonth && <button className="btn" type="button" onClick={() => showDay(todayD)}>今日</button>}</div>
        <span className="seg viewtoggle" role="group" aria-label="表示の切り替え">
          {(['day', 'week', 'month'] as const).map((v) => <a key={v} href="#" onClick={(e) => { e.preventDefault(); changeView(v); }} aria-current={view === v ? 'page' : undefined}>{{ day: '日', week: '週', month: '月' }[v]}</a>)}
        </span>
      </div>

      <div className="shift-direct-controls">
        <button type="button" className={`btn shift-tap-mode${tapMode ? ' primary' : ''}`} aria-pressed={tapMode} disabled={pending} onClick={toggleTapMode}>{tapMode ? 'タップ選択を終了' : '日付をまとめて入力'}</button>
        {view !== 'day' && <span className="sub shift-direct-hint">空白マスをドラッグしてまとめて入力。クリックで個別編集、Ctrl（⌘）・Shiftでも選択できます。</span>}
        {(bulk || tapMode || bulkError) && !bulkEd && <div className={`shift-direct-bar${tapMode ? ' shift-tap-active' : ''}${dragging ? ' shift-dragging' : ''}`} role="group" aria-label="選択したシフトの操作">
          <strong className="bulk-shift-count" aria-live="polite">{bulk ? `${names[bulk.staffId]}：${bulk.days.length}日選択` : tapMode ? '日付をタップしてください' : '選択できません'}</strong>
          <button type="button" className="btn" disabled={pending} onClick={endBulk}>選択解除</button>
          <button type="button" className="btn primary" disabled={!bulk || bulk.days.length < 2 || pending} onClick={() => { setBulkError(''); setBulkEd({ s: 600, e: 1020 }); }}>まとめて編集</button>
          {bulk && <p className="sub bulk-shift-dates">選択日：{bulk.days.map(d => `${p.month}/${d}`).join('、')}</p>}
          {bulkError && <p className="err" role="alert">{bulkError}</p>}
        </div>}
      </div>
      {view === 'day' && (() => {
        const d = sel, w = wd(d);
        const people = p.staff.map((st) => ({ st, sh: get(st.id, d), h: hopes[`${st.id}|${key(d)}`] }))
          .sort((a, b) => Number(!!b.sh) - Number(!!a.sh) || Number(!!b.h) - Number(!!a.h) || (a.sh?.s ?? a.h?.s ?? 9999) - (b.sh?.s ?? b.h?.s ?? 9999));
        const c = totals.dayCost[d], bd = budgetOf(d);
        const ticks: number[] = []; for (let h = TL_S / 60; h <= TL_E / 60; h += 3) ticks.push(h);
        return (
          <div className="dayview">
            <div className="dstrip" role="group" aria-label="日付を選ぶ">
              {days.map((x) => (
                <button key={x} type="button" className={wd(x) === 6 ? 'sat' : wd(x) === 0 ? 'sun' : ''} aria-pressed={x === d} onClick={() => setSel(x)} id={`ds-${x}`}>
                  <b>{x}</b><small>{WD[wd(x)]}</small>
                  <i className={totals.dayCost[x] > budgetOf(x) ? 'over' : ''}>{totals.dayN[x] ? `${totals.dayN[x]}人` : '—'}</i>
                  {shortOf(x) > 0 && <i className="over">枠−{shortOf(x)}</i>}
                </button>
              ))}
            </div>
            <div className="daycard">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <b>{p.month}/{d}（{WD[w]}）<span className="sub" style={{ fontWeight: 400, fontSize: 13, marginLeft: 6 }}>{totals.dayN[d]}人</span></b>
                <span className="row">
                  <button className="btn" style={{ minWidth: 48 }} type="button" disabled={d <= 1} onClick={() => setSel(d - 1)} aria-label="前の日">‹</button>
                  <button className="btn" style={{ minWidth: 48 }} type="button" disabled={d >= nd} onClick={() => setSel(d + 1)} aria-label="次の日">›</button>
                </span>
              </div>
              <div className="daymoney"><span>人件費 <b className={`num${c > bd ? ' bad-t' : ''}`}>{yen(c)}</b></span><span>予算 <b className="num">{yen(bd)}</b></span><span className={c > bd ? 'bad-t' : 'ok-t'}>{c > bd ? '超過' : '残り'} <b className="num">{yen(Math.abs(bd - c))}</b></span></div>
              {slotState[d]?.length ? (
                <div className="dslot-sum" aria-label="この日の勤務枠">
                  {slotState[d].map(({ slot, n }) => (
                    <span key={slot.id} className={`dslot-chip${n < slot.capacity ? ' short' : ''}`}>
                      {slot.label && <b>{slot.label}</b>} <span className="num">{hm(slot.start_min)}〜{hm(slot.end_min)}</span> <b className="num">{n}/{slot.capacity}人</b>{n < slot.capacity && <>　あと{slot.capacity - n}人</>}
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="only-sp roster">
                <h3>登録シフト <span className="sub">（{status === 'published' ? '公開済み' : '下書き含む'}）</span></h3>
                {!people.some(x => x.sh) && <p className="sub">シフトはまだありません</p>}
                {people.filter(x => x.sh).map(({ st, sh, h }) => (
                  <button key={st.id} type="button" className="roster-person" onClick={() => open(st.id, d)} aria-label={`${st.name} ${p.month}月${d}日 編集`}>
                    <span><b>{st.name}</b><strong className="num">{partsText(partsOf({ start: sh!.s, end: sh!.e, parts: sh!.parts }))}</strong>{mismatch(st.id, d) && <small className="warn-t">希望と異なる{h ? `：${hopeText(h)}` : ''}</small>}</span><span className="roster-edit">編集 ›</span>
                  </button>
                ))}
                {people.some(x => !x.sh && x.h) && <><h3>出勤希望のみ（未割当）</h3>{people.filter(x => !x.sh && x.h).map(({ st, h }) => (
                  <button key={st.id} className="roster-person roster-hope" type="button" onClick={() => open(st.id, d)}><span><b>{st.name}</b><strong>{hopeText(h!)}</strong></span><span className="roster-edit">追加 ＋</span></button>
                ))}</>}
                {people.some(x => !x.sh && !x.h) && <details className="roster-more"><summary>ほかのスタッフに追加（{people.filter(x => !x.sh && !x.h).length}人）</summary>{people.filter(x => !x.sh && !x.h).map(({ st }) => <button key={st.id} type="button" className="roster-person" onClick={() => open(st.id, d)}><b>{st.name}</b><span className="roster-edit">追加 ＋</span></button>)}</details>}
              </div>
              <div className="bars only-pc" role="list">
                <div className="bars-axis" aria-hidden><span />{<div>{ticks.map((h) => <i key={h} style={{ left: `${pct(h * 60)}%` }}>{h}</i>)}</div>}</div>
                {people.map(({ st, sh, h }) => (
                  <button key={st.id} type="button" role="listitem" className={`barrow${sh ? ' on' : ''}${mismatch(st.id, d) ? ' mis' : ''}`} onClick={() => open(st.id, d)} aria-label={`${st.name} ${p.month}月${d}日`}>
                    <span className="bn"><b>{st.name}</b><small>{sh ? (isSplit(sh.parts) ? `${hm(sh.s)}〜${hm(sh.e)}（${sh.parts.length}回）` : `${hm(sh.s)}〜${hm(sh.e)}`) : h ? `希望 ${periodsOf(h.parts) ? periodsLabel(periodsOf(h.parts)!) : `${hs(h.s)}-${hs(h.e)}`}` : submittedSet.has(st.id) ? '希望なし' : '希望未提出'}</small></span>
                    <span className="bt">
                      {ticks.map((x) => <i key={x} className="grid" style={{ left: `${pct(x * 60)}%` }} />)}
                      {h && partsOf({ start: h.s, end: h.e, parts: h.parts }).map(([a, b]) => <i key={`h${a}`} className="hb" style={{ left: `${pct(a)}%`, width: `${pct(b) - pct(a)}%` }} />)}
                      {sh ? partsOf({ start: sh.s, end: sh.e, parts: sh.parts }).map(([a, b]) => <i key={a} className="sb" style={{ left: `${pct(a)}%`, width: `${pct(b) - pct(a)}%` }} />) : <i className="plus">＋</i>}
                    </span>
                  </button>
                ))}
              </div>
              <p className="sub only-pc" style={{ margin: 0 }}>名前の行を押すと、その人のこの日のシフトを入力できます。</p>
            </div>
          </div>
        );
      })()}

      {view === 'week' && (() => {
        const first = sel - wd(sel); // 日曜はじまり
        const wk = Array.from({ length: 7 }, (_, i) => first + i);
        const inM = (d: number) => d >= 1 && d <= nd;
        const md = (d: number) => { const t = new Date(p.year, p.month - 1, d); return `${t.getMonth() + 1}/${t.getDate()}`; };
        return (
          <div className="weekview">
            <div className="weeknav">
              <button className="btn" type="button" disabled={first <= 1} onClick={() => setSel(Math.max(1, first - 7))} aria-label="前の週">‹</button>
              <b className="num">{md(first)}（日）〜 {md(first + 6)}（土）</b>
              <button className="btn" type="button" disabled={first + 7 > nd} onClick={() => setSel(Math.min(nd, first + 7))} aria-label="次の週">›</button>
            </div>
            <table className="wgrid shift-drag-grid">
              <thead><tr><th className="wn" />
                {wk.map((d) => <th key={d} className={`${wd(d) === 6 ? 'sat' : wd(d) === 0 ? 'sun' : ''}${inM(d) ? '' : ' out'}`}>
                  {inM(d) ? <button type="button" onClick={() => showDay(d)} aria-label={`${p.month}月${d}日の配置`}><b className="num">{d}</b><small>{WD[wd(d)]}</small></button> : <span><b className="num">{new Date(p.year, p.month - 1, d).getDate()}</b><small>{WD[(wd(d) + 7) % 7]}</small></span>}
                </th>)}
              </tr></thead>
              <tbody>
                {p.staff.map((st) => {
                  const [last, given] = st.name.split(/\s+/);
                  return (
                    <tr key={st.id}>
                      <th className="wn"><b>{last}</b>{given && <small>{given}</small>}</th>
                      {wk.map((d) => {
                        if (!inM(d)) return <td key={d} className="out" />;
                        const sh = get(st.id, d), h = hopes[`${st.id}|${key(d)}`];
                        return (
                          <td key={d} className={`${h ? 'hope' : ''}${mismatch(st.id, d) ? ' mis' : ''}${selected(st.id, d) ? ' bulk-selected' : ''}`}>
                            <button type="button" {...cellEvents(st.id, d)} aria-label={`${st.name} ${p.month}月${d}日`}>
                              {sh ? <span className={`wchip num${isSplit(sh.parts) ? ' split' : ''}`} title={isSplit(sh.parts) ? partsText(sh.parts, '\n') : undefined}><span>{hs(sh.s)}</span><span>{hs(sh.e)}</span></span> : h ? <span className={`whope num${isSplit(h.parts) ? ' split' : ''}`} title={h.parts ? hopeText(h) : undefined}>{hs(h.s)}<br />{hs(h.e)}</span> : null}
                            </button>
                          </td>);
                      })}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr><th className="wn">人数</th>{wk.map((d) => <td key={d} className={inM(d) ? '' : 'out'}>{inM(d) ? `${totals.dayN[d]}人` : ''}</td>)}</tr>
                {hasSlots && <tr><th className="wn">枠の不足</th>{wk.map((d) => { if (!inM(d)) return <td key={d} className="out" />; const c = slotCell(d); return <td key={d} className={c.cls.trim()} title={slotTitle(d)}>{c.text}</td>; })}</tr>}
                <tr><th className="wn">人件費</th>{wk.map((d) => <td key={d} className={inM(d) ? (totals.dayCost[d] > budgetOf(d) ? 'over' : totals.dayCost[d] ? 'under' : '') : 'out'}>{inM(d) ? (totals.dayCost[d] ? man1(totals.dayCost[d]) : '—') : ''}</td>)}</tr>
              </tfoot>
            </table>
            <p className="sub" style={{ margin: '6px 0 0' }}>人件費は万円。赤は日予算超過。日付を押すとその日の配置を表示します。</p>
          </div>
        );
      })()}

      {view === 'month' && <>
        {/* スマホ：月のカレンダーで全日を一目で */}
        <div className="only-sp">
          <div className="mcal">
            {WD.map((x, i) => <div key={x} className={`mh${i === 6 ? ' sat' : i === 0 ? ' sun' : ''}`}>{x}</div>)}
            {Array.from({ length: wd(1) }, (_, i) => <div key={`b${i}`} />)}
            {days.map((d) => {
              const c = totals.dayCost[d], b = budgetOf(d);
              return (
                <button key={d} type="button" className={`mc${c > b ? ' over' : c ? ' under' : ''}${wd(d) === 6 ? ' sat' : wd(d) === 0 ? ' sun' : ''}`} onClick={() => showDay(d)} aria-label={`${p.month}月${d}日 ${totals.dayN[d]}人`}>
                  <b className="num">{d}</b>
                  <span className="mn">{totals.dayN[d] ? `${totals.dayN[d]}人` : '—'}</span>
                  <span className="mm num">{c ? man1(c) : ''}</span>
                  {slotState[d]?.length ? <span className={`mslot${shortOf(d) ? ' short' : ''}`}>{shortOf(d) ? `枠−${shortOf(d)}` : '枠✓'}</span> : null}
                </button>
              );
            })}
          </div>
          <p className="sub" style={{ margin: '8px 0 0' }}>各日の人数と予定人件費（万円）。赤は日予算超過、緑は予算内。{hasSlots && '「枠−1」は勤務枠があと1人足りない日。'}日付を押すとその日の配置を表示します。</p>
        </div>
        {/* PC：スタッフ×日の表（全日が入る幅に） */}
        <div className="only-pc">
          <p className="sub" style={{ margin: '0 0 6px' }}>マスを押して入力。日付を押すと1日の配置を表示</p>
          <div className="grid-wrap" style={{ maxHeight: '70vh' }}>
            <table className="sgrid mgrid shift-drag-grid">
              <thead><tr><th className="sc">スタッフ（時給）</th>
                {days.map((d) => (
                  <th key={d} className={`dh${wd(d) === 6 ? ' sat' : wd(d) === 0 ? ' sun' : ''}`}>
                    <button style={{ all: 'unset', cursor: 'pointer', display: 'block', width: '100%' }} onClick={() => showDay(d)} aria-label={`${p.month}月${d}日の配置`}><b>{d}</b><small>{WD[wd(d)]}</small></button>
                  </th>))}
                <th className="tot">月計</th></tr></thead>
              <tbody>
                {p.staff.map((st) => (
                  <tr key={st.id}>
                    <th className="sc staffc"><b>{st.name}</b><small>{st.monthly ? '月給' : wageLabel(st.id)}{!submittedSet.has(st.id) && !st.monthly && <span style={{ color: 'var(--bad)' }}> ・ 希望未提出</span>}</small></th>
                    {days.map((d) => {
                      const sh = get(st.id, d), h = hopes[`${st.id}|${key(d)}`];
                      return (
                        <td key={d} className={`c${h ? ' hope' : ''}${mismatch(st.id, d) ? ' mis' : ''}${selected(st.id, d) ? ' bulk-selected' : ''}`}>
                          <button type="button" {...cellEvents(st.id, d)} aria-label={`${st.name} ${p.month}月${d}日`}>
                            {sh ? <span className={`mchip num${isSplit(sh.parts) ? ' split' : ''}`} title={isSplit(sh.parts) ? partsText(sh.parts, '\n') : undefined}><span>{hs(sh.s)}</span><span>{hs(sh.e)}</span></span> : h ? <span className={`mhope num${isSplit(h.parts) ? ' split' : ''}`} title={h.parts ? hopeText(h) : undefined}>{hs(h.s)}<br />{hs(h.e)}</span> : null}
                          </button>
                        </td>);
                    })}
                    <td className="tot"><b>{((totals.staffCost[st.id]?.w ?? 0) / 60).toFixed(1)}h</b><small>{yen(totals.staffCost[st.id]?.c ?? 0)}</small></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><th className="sc">人数</th>{days.map((d) => <td key={d} className={`f${totals.dayN[d] ? '' : ' zero'}`}>{totals.dayN[d]}人</td>)}<td className="tot" /></tr>
                {hasSlots && <tr><th className="sc">勤務枠の不足（人）</th>{days.map((d) => { const c = slotCell(d); return <td key={d} className={`f${c.cls}`} title={slotTitle(d)}>{c.text}</td>; })}<td className="tot"><small>{days.reduce((a, d) => a + shortOf(d), 0)}人不足</small></td></tr>}
                <tr><th className="sc">予定人件費（万）</th>{days.map((d) => <td key={d} className={`f${totals.dayCost[d] > budgetOf(d) ? ' over' : totals.dayCost[d] ? '' : ' zero'}`}>{totals.dayCost[d] ? man1(totals.dayCost[d]) : '—'}</td>)}<td className="tot"><b>{yen(totals.cost)}</b></td></tr>
                <tr><th className="sc">日予算との差（万）</th>{days.map((d) => { const c = totals.dayCost[d], b = budgetOf(d), df = b - c; return <td key={d} className={`f${c === 0 ? ' zero' : df < 0 ? ' over' : ' under'}`}>{c === 0 ? man1(b) : (df < 0 ? '−' : '+') + man1(Math.abs(df))}</td>; })}<td className="tot"><small>{yen(budget - totals.cost)}</small></td></tr>
              </tfoot>
            </table>
          </div>
        </div>
      </>}
      {/* スマホ：1枚にまとめる */}
      <details className="card ssum-sp only-sp" aria-label="人件費のサマリー">
        <summary><b>月の人件費・シフト公開</b> <span className="sub">{yen(totals.cost)}／{filled}日</span></summary>
        <div className="ssum-content">
        <div className="row" style={{ justifyContent: 'space-between' }}>{pill}<span className={`savestate${pending ? '' : ' ok'}`} aria-live="polite">{pending ? '保存中…' : '✓ 保存済み'}</span></div>
        <div className="ssum-cost"><b className="num">{yen(totals.cost)}</b><span className="sub">／予算 {yen(budget)}</span><b className={`num ssum-pct ${ratio > 1 ? 'bad-t' : 'ok-t'}`}>{(ratio * 100).toFixed(0)}%</b></div>
        <div className={`budgetbar${ratio > 1 ? ' over' : ''}`} style={{ marginTop: 0 }}><i style={{ width: `${Math.min(ratio, 1) * 100}%` }} /></div>
        <div className="ssum-meta"><span>予算超過 <b className={overDays ? 'bad-t' : ''}>{overDays}日</b></span><span>労働 <b>{(totals.work / 60).toFixed(0)}h</b></span><span>希望外 <b className={mis ? 'warn-t' : ''}>{mis}件</b></span><span>入力 <b>{filled}/{nd}日</b></span></div>
        <div className="ssum-btns">{auto(true)}{importer}{publishBtn}</div>
        </div>
      </details>

      <p className="sub" style={{ marginTop: 12 }}>人件費＝時給×実働時間。実働時間は、6時間超で45分、8時間超で60分の休憩を自動で差し引いた時間です（深夜・残業の割増や交通費は入れていません）。スマレジから取り込んだシフトと、授業のコマで出た希望から「希望どおり」で入れたシフトは、時間帯どおりに数えます（休憩を自動で引かず、「8:45〜10:15・10:30〜12:00」のように分かれた日は間の時間を入れません。分かれた日はマスに点線の印）。</p>

      {bulk && bulkEd && (() => {
        const st = p.staff.find(x => x.id === bulk.staffId)!;
        const valid = bulkEd.e > bulkEd.s;
        const outside = bulk.days.filter(d => { const h = hopes[`${st.id}|${key(d)}`]; return h ? !within(bulkEd, h) : submittedSet.has(st.id); });
        const added = valid ? bulk.days.reduce((a, d) => a + costOf(st, d, bulkEd).total, 0) : 0;
        const over = valid ? bulk.days.filter(d => totals.dayCost[d] + costOf(st, d, bulkEd).total > budgetOf(d)) : [];
        return <div className="scrim" onClick={e => { if (!pending && e.target === e.currentTarget) setBulkEd(null); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="bulkT">
            <h3 id="bulkT">{st.name}：{bulk.days.length}日をまとめて編集</h3>
            <p className="meta">対象日：{bulk.days.map(d => `${p.month}/${d}（${WD[wd(d)]}）`).join('、')}</p>
            <div className="hopebox ok">選択した未登録の日に同じ勤務時間を追加します。登録済みのシフトは上書きしません。{status !== 'draft' && '公開済みの月はスタッフにもすぐ反映されます。'}</div>
            <div className="pats">{PATTERNS.map(pt => <button key={pt.n} disabled={pending} onClick={() => setBulkEd({ s: pt.s, e: pt.e })}><b>{pt.n}</b><span className="num">{hs(pt.s)}-{hs(pt.e)}</span></button>)}</div>
            <div className="row">
              <label htmlFor="bulkStart" className="sub">開始</label>
              <select id="bulkStart" className="sel" disabled={pending} value={bulkEd.s} onChange={e => setBulkEd({ ...bulkEd, s: Number(e.target.value) })}>{TIMES.map(x => <option key={x} value={x}>{hm(x)}</option>)}</select>
              <label htmlFor="bulkEnd" className="sub">終了</label>
              <select id="bulkEnd" className="sel" disabled={pending} value={bulkEd.e} onChange={e => setBulkEd({ ...bulkEd, e: Number(e.target.value) })}>{TIMES.map(x => <option key={x} value={x}>{hm(x)}</option>)}</select>
            </div>
            {!valid && <p className="err">終了時刻を開始時刻より後にしてください。</p>}
            {valid && outside.length > 0 && <p className="err" style={{ color: 'var(--warn)' }}>出勤希望と異なる日：{outside.map(d => `${d}日`).join('、')}。本人に確認してから確定してください。</p>}
            {valid && <div className={`delta${totals.cost + added > budget || over.length ? ' over' : ''}`}>月の予定人件費 {yen(totals.cost)} → <b>{yen(totals.cost + added)}</b>（+{yen(added)}）{over.length > 0 && <><br />日予算超過：{over.map(d => `${d}日`).join('、')}</>}</div>}
            {bulkError && <p className="err" role="alert">{bulkError}</p>}
            <div className="actions"><button type="button" className="btn" disabled={pending} onClick={() => setBulkEd(null)}>キャンセル</button><button type="button" className="btn primary" disabled={pending || !valid} onClick={saveBulk}>{pending ? '保存中…' : `${bulk.days.length}日分を保存する`}</button></div>
          </div>
        </div>;
      })()}

      {ed && (() => {
        const st = p.staff.find((x) => x.id === ed.staffId)!;
        const h = hopes[`${ed.staffId}|${key(ed.d)}`];
        const valid = ed.e > ed.s;
        const kept = keepParts(ed);
        const r = valid ? costOf(st, ed.d, { s: ed.s, e: ed.e, parts: kept ? ed.parts : null }) : null;
        const old = get(ed.staffId, ed.d), oldC = old ? costOf(st, ed.d, old).total : 0;
        const after = totals.cost - oldC + (r?.total ?? 0), dayAfter = totals.dayCost[ed.d] - oldC + (r?.total ?? 0);
        const outside = valid && (h ? !within({ s: ed.s, e: ed.e, parts: kept ? ed.parts : null }, h) : submittedSet.has(st.id));
        return (
          <div className="scrim" onClick={(e) => e.target === e.currentTarget && setEd(null)}>
            <div className="modal" role="dialog" aria-modal="true" aria-labelledby="edT">
              <h3 id="edT">{st.name}　{p.month}/{ed.d}（{WD[wd(ed.d)]}）</h3>
              <div className="meta">時給 {yen(rate(st.id, key(ed.d)))}</div>
              <div className={`hopebox ${h ? 'ok' : 'ng'}`}>{h ? `出勤希望：${hopeText(h)}` : submittedSet.has(st.id) ? 'この日は出勤希望がありません' : '希望が未提出です'}</div>
              <div className="pats">
                {h && <button onClick={() => setEd({ ...ed, s: h.s, e: h.e, parts: h.parts ?? null })}><b>希望どおり</b><span className="num">{h.parts && periodsOf(h.parts) ? periodsLabel(periodsOf(h.parts)!) : `${hs(h.s)}-${hs(h.e)}`}</span></button>}
                {(slotState[ed.d] ?? []).map(({ slot, n }) => <button key={`sl${slot.id}`} className="pat-slot" onClick={() => setEd({ ...ed, s: slot.start_min, e: slot.end_min, parts: null })}><b>{slot.label || '勤務枠'}（{n}/{slot.capacity}）</b><span className="num">{hs(slot.start_min)}-{hs(slot.end_min)}</span></button>)}
                {PATTERNS.map((pt) => <button key={pt.n} onClick={() => setEd({ ...ed, s: pt.s, e: pt.e })}><b>{pt.n}</b><span className="num">{hs(pt.s)}-{hs(pt.e)}</span></button>)}
              </div>
              <div className="row">
                <label htmlFor="es" className="sub">開始</label>
                <select id="es" className="sel" value={ed.s} onChange={(e) => setEd({ ...ed, s: Number(e.target.value) })}>{TIMES.map((x) => <option key={x} value={x}>{hm(x)}</option>)}</select>
                <label htmlFor="ee" className="sub">終了</label>
                <select id="ee" className="sel" value={ed.e} onChange={(e) => setEd({ ...ed, e: Number(e.target.value) })}>{TIMES.map((x) => <option key={x} value={x}>{hm(x)}</option>)}</select>
              </div>
              {ed.parts && ed.parts.length > 0 && (
                <div className={`hopebox ${kept ? 'ok' : 'ng'}`} style={{ marginTop: 8 }}>
                  {kept
                    ? (isSplit(ed.parts)
                      ? <>時間帯どおり：<b className="num">{partsText(ed.parts)}</b>（間の {partsText(gapsOf(ed.parts))} は勤務に入れず、休憩も引きません）</>
                      : <>時間帯どおり：<b className="num">{partsText(ed.parts)}</b>（休憩を自動で引きません）</>)
                    : <>開始・終了を変えたので、アプリで入れたシフトと同じ数え方（6時間超で45分・8時間超で60分の休憩を引く）になります（元の時間：{partsText(ed.parts)}）</>}
                </div>
              )}
              {!valid && <p className="err">終了時刻を開始時刻より後にしてください。</p>}
              {outside && <p className="err" style={{ color: 'var(--warn)' }}>出勤希望の日・時間帯から外れています。本人に確認してから確定してください。</p>}
              {r && (
                <div className="calc">
                  <span>{r.breakMin ? (kept ? `実働（間の${r.breakMin}分を除く）` : `実働（休憩${r.breakMin}分を控除）`) : kept ? '実働（休憩を引かない）' : '実働'}</span><span className="r">{(r.workMin / 60).toFixed(2).replace(/\.?0+$/, '')}時間</span>
                  <span>時給</span><span className="r">{yen(rate(st.id, key(ed.d)))}</span>
                  <b>このシフトの人件費（時給×実働）</b><b className="r">{yen(r.total)}</b>
                </div>
              )}
              <div className={`delta${after > budget || dayAfter > budgetOf(ed.d) ? ' over' : ''}`}>
                月の予定人件費 <b className="num">{yen(totals.cost)}</b> → <b className="num">{yen(after)}</b>（{after >= totals.cost ? '+' : '−'}{man(Math.abs(after - totals.cost))}円）<br />
                この日の人件費 <b className="num">{yen(dayAfter)}</b>／日予算 <span className="num">{yen(budgetOf(ed.d))}</span>{dayAfter > budgetOf(ed.d) && '（超過）'}
              </div>
              <div className="actions">
                {ed.had && <button className="btn danger left" onClick={() => save(true)}>シフトを外す</button>}
                <button className="btn" onClick={() => setEd(null)}>キャンセル</button>
                <button className="btn primary" disabled={!valid} onClick={() => save(false)}>保存する</button>
              </div>
            </div>
          </div>
        );
      })()}

      {confirm && (
        <div className="scrim" onClick={(e) => e.target === e.currentTarget && setConfirm(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="cfT">
            <h3 id="cfT">{status === 'draft' ? `${p.month}月のシフトを確定して公開します` : '変更を公開します'}</h3>
            <p className="meta">公開すると、{p.store.name}のスタッフ全員が全員分のシフトを見られるようになります。</p>
            <div className="grid-wrap"><table className="tbl"><tbody>
              <tr><td>予定人件費</td><td className="num">{yen(totals.cost)}（予算比 {(ratio * 100).toFixed(1)}%）</td></tr>
              <tr><td className={overDays ? 'bad-t' : ''}>日予算を超えた日</td><td className="num">{overDays}日</td></tr>
              <tr><td className={mis ? 'warn-t' : ''}>希望とずれているシフト</td><td className="num">{mis}件</td></tr>
              <tr><td>誰も入っていない日</td><td className="num">{nd - filled}日</td></tr>
            </tbody></table></div>
            <p className="sub">注意事項があっても公開できます。公開後も編集でき、変更は改めて公開します。</p>
            <div className="actions"><button className="btn" onClick={() => setConfirm(false)}>戻って調整する</button><button className="btn primary" onClick={publish} disabled={pending}>{status === 'draft' ? '確定して公開する' : '変更を公開する'}</button></div>
          </div>
        </div>
      )}
      {toastNode}
    </>
  );
}
