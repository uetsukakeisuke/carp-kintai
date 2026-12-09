'use client';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  addExpenseAction, addExpensesAction, updateExpenseAction, deleteExpenseAction, saveExpenseFooterAction, saveTravelAction, deleteTravelAction, rotateExpenseSecretAction,
} from '@/app/actions';
import { ActionButton } from '@/components/ActionButton';
import { useToast } from '@/components/Toast';
import { call, timedOut } from '@/lib/call';
import {
  CATEGORIES, DIEM_PRESETS, LODGE_PRESETS, MAX_DIEM, MAX_ITEMS, MAX_LINES, MAX_SCHEDULE, TRAVEL_KINDS, expenseTotals, travelTotals,
  moveDay, parsePastedItems, parsePastedLines, type Usual, type UsualLine,
  type Category, type DiemLine, type ExpenseItem, type ExpenseMonth, type Travel, type TripLine, type TripStop,
} from '@/lib/expenses';

type Res = { ok: true; message?: string } | { ok: false; error: string };
const yen = (n: number) => '¥' + Math.round(n).toLocaleString('ja-JP');
const md = (d: string | null | undefined) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');
const num = (s: string) => { const n = Number(String(s).replace(/[,，円¥\s]/g, '')); return Number.isFinite(n) ? n : 0; };
/** その月の中の日（今日がその月なら今日、違えば1日） */
const dayIn = (ym: string, today: string) => (today.startsWith(ym) ? today : `${ym}-01`);

function useRun() {
  const [toast, node] = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<Res>, after?: () => void) => start(async () => {
    const r = await call(fn);
    toast(r.ok ? r.message ?? '完了しました' : r.error);
    if (r.ok) after?.();
    else if (!timedOut(r)) router.refresh();
  });
  return { run, pending, node, toast };
}

// ===================== 現金経費精算 =====================
type ItemDraft = { day: string; category: Category; payee: string; amount: string; doc: string; subject: string };
const toDraft = (it: ExpenseItem): ItemDraft => ({ day: it.day ?? '', category: it.category, payee: it.payee, amount: String(it.amount), doc: it.doc ?? '', subject: it.subject ?? '' });

export function ExpenseBoard({ ym, today, items: initial, month, defaultPerson, usual, prev }: {
  ym: string; today: string; items: ExpenseItem[]; month: ExpenseMonth | null; defaultPerson: string; usual: Usual[]; prev: ExpenseItem[];
}) {
  const { run, pending, node, toast } = useRun();
  const [items, setItems] = useState(initial);
  useEffect(() => setItems(initial), [initial]);
  const [editing, setEditing] = useState<number | null>(null);
  const [mode, setMode] = useState<'one' | 'table' | 'copy'>('one');
  const [fill, setFill] = useState<{ n: number; v: Partial<ItemDraft> } | null>(null);
  const day0 = dayIn(ym, today);
  const blankRow = (): ItemDraft => ({ day: day0, category: '消耗品費', payee: '', amount: '', doc: '', subject: '' });
  const [rows, setRows] = useState<ItemDraft[]>(() => [blankRow(), blankRow(), blankRow()]);
  const t = expenseTotals(items);
  const room = MAX_ITEMS - items.length;
  const full = room <= 0;
  const fromUsual = (u: Usual): Partial<ItemDraft> => ({ category: u.category, payee: u.payee, amount: String(u.amount), doc: u.doc ?? '', subject: u.subject ?? '' });
  const pick = (u: Usual) => {
    if (mode === 'table') {
      setRows((r) => { const i = r.findIndex((x) => !x.payee.trim() && !x.amount.trim()); const row = { ...blankRow(), ...fromUsual(u) }; return i >= 0 ? r.map((x, j) => (j === i ? { ...row, day: x.day } : x)) : [...r, row]; });
    } else setFill({ n: Date.now(), v: fromUsual(u) });
  };
  const loadPrev = (sel: ExpenseItem[]) => {
    setRows(sel.map((it) => ({ ...toDraft(it), day: moveDay(it.day, ym) })));
    setMode('table');
    toast(`${sel.length}件を表に入れました。金額と日付を確かめて「まとめて追加」を押してください`);
  };

  return (
    <>
      {full
        ? <p className="banner warn" style={{ margin: '0 0 10px' }}>用紙の行数（{MAX_ITEMS}行）に達しました。まとめられる行をまとめてください。</p>
        : (
          <div className="ex-add">
            <div className="seg ex-modes" role="tablist" aria-label="入れ方">
              {([['one', '1件ずつ'], ['table', '表でまとめて'], ['copy', '前の月から写す']] as const).map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>
              ))}
            </div>
            {mode !== 'copy' && usual.length > 0 && (
              <div className="ex-chips" aria-label="よく使う経費">
                <span className="sub">よく使う：</span>
                {usual.map((u) => (
                  <button key={u.payee + u.category} type="button" className="ex-chip" onClick={() => pick(u)} title={`${u.category}・この1年で${u.n}回`}>
                    {u.payee}<small className="num">{yen(u.amount)}</small>
                  </button>
                ))}
              </div>
            )}
            {mode === 'one' && (
              <ItemForm key={`add-${ym}`} ym={ym} busy={pending} submitLabel="追加" keepAfter fill={fill}
                initial={blankRow()}
                onSubmit={(v, done) => run(() => addExpenseAction({ ...v, ym }), done)} />
            )}
            {mode === 'table' && (
              <BulkTable ym={ym} rows={rows} setRows={setRows} room={room} busy={pending} blankRow={blankRow} toast={toast}
                onSave={(list) => run(() => addExpensesAction(ym, list), () => setRows([blankRow(), blankRow(), blankRow()]))} />
            )}
            {mode === 'copy' && <CopyPrev key={ym} ym={ym} prev={prev} room={room} onLoad={loadPrev} />}
          </div>
        )}

      {items.length > 0 ? (
        <>
        <div className="ex-list-h"><b>入力済み</b><span className="sub">{items.length}件・日付順</span></div>
        <ul className="ex-list" aria-label="この月の経費">
          {items.map((it) => (
            <li key={it.id} className="ex-row">
              <span className="ex-d num">{md(it.day) || '—'}</span>
              <span className="ex-t">
                <b>{it.payee}</b>
                <small><span className="ex-cat">{it.category === 'その他' && it.subject ? `その他（${it.subject}）` : it.category}</span>{it.doc}</small>
              </span>
              <span className="ex-amt num">{yen(it.amount)}</span>
              <button type="button" className="btn ghost tk-edit" onClick={() => setEditing(editing === it.id ? null : it.id)} aria-expanded={editing === it.id}>
                {editing === it.id ? '閉じる' : '編集'}
              </button>
              {editing === it.id && (
                <div className="tk-form">
                  <ItemForm ym={ym} busy={pending} submitLabel="保存" initial={toDraft(it)}
                    onSubmit={(v) => run(() => updateExpenseAction(it.id, { ...v, ym }), () => setEditing(null))}
                    onDelete={() => { if (window.confirm(`「${it.payee}」（${yen(it.amount)}）を消しますか？`)) run(() => deleteExpenseAction(it.id), () => setEditing(null)); }} />
                </div>
              )}
            </li>
          ))}
        </ul>
        </>
      ) : <p className="ex-empty">この月の経費はまだありません。上の欄から1件ずつ入れてください。</p>}

      {items.length > 0 && (
        <div className="ex-sum">
          {CATEGORIES.filter((c) => t.byCat[c]).map((c) => <span key={c}>{c} <b>{yen(t.byCat[c])}</b></span>)}
          <span className="ex-total">合計 <b>{yen(t.total)}</b></span>
        </div>
      )}

      <FooterForm key={`f-${ym}`} ym={ym} month={month} defaultPerson={defaultPerson} busy={pending}
        onSubmit={(v) => run(() => saveExpenseFooterAction({ ...v, ym }))} />
      {node}
    </>
  );
}

function ItemForm({ ym, initial, busy, submitLabel, onSubmit, onDelete, keepAfter, fill }: {
  ym: string; initial: ItemDraft; busy: boolean; submitLabel: string; keepAfter?: boolean; fill?: { n: number; v: Partial<ItemDraft> } | null;
  onSubmit: (v: ItemDraft, done: () => void) => void; onDelete?: () => void;
}) {
  const [v, setV] = useState(initial);
  // 「よく使う」を押したら、日付はそのままで中身を入れる
  useEffect(() => { if (fill) setV((o) => ({ ...o, ...fill.v })); }, [fill]);
  const set = <K extends keyof ItemDraft>(k: K, x: ItemDraft[K]) => setV((o) => ({ ...o, [k]: x }));
  const ok = v.payee.trim() && num(v.amount) !== 0;
  const outside = v.day && !v.day.startsWith(ym);
  const submit = () => {
    if (!ok) return;
    // 追加したら、日付と科目はそのまま（続けて入れやすく）
    onSubmit(v, () => { if (keepAfter) setV((o) => ({ ...o, payee: '', amount: '', doc: '', subject: '' })); });
  };
  return (
    <form className="ex-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="ex-item-grid">
        <label className="field f-day"><span>日付</span><input className="in" type="date" value={v.day} onChange={(e) => set('day', e.target.value)} /></label>
        <label className="field f-cat"><span>科目</span>
          <select className="sel" value={v.category} onChange={(e) => set('category', e.target.value as Category)}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="field f-amt"><span>金額（円）</span><input className="in num" inputMode="numeric" value={v.amount} onChange={(e) => set('amount', e.target.value)} placeholder="3300" /></label>
        <label className="field f-payee"><span>支払内容／支払先</span><input className="in" value={v.payee} onChange={(e) => set('payee', e.target.value)} maxLength={100} placeholder="例：コピー用紙　アスクル" /></label>
        <label className="field f-doc"><span>資料</span><input className="in" value={v.doc} onChange={(e) => set('doc', e.target.value)} maxLength={30} placeholder="領収書" list="ex-docs" /></label>
        {v.category === 'その他' && <label className="field f-sub"><span>その他の科目名</span><input className="in" value={v.subject} onChange={(e) => set('subject', e.target.value)} maxLength={30} placeholder="例：租税公課" /></label>}
      </div>
      <datalist id="ex-docs"><option value="領収書" /><option value="レシート" /><option value="納付依頼書" /><option value="請求書" /></datalist>
      {outside && <p className="sub" style={{ margin: 0 }}>日付が{Number(ym.slice(5))}月ではありませんが、{Number(ym.slice(5))}月分の精算として入れます。</p>}
      <div className="row ex-form-a">
        {onDelete && <button type="button" className="btn ghost bad-t" onClick={onDelete} disabled={busy}>この行を消す</button>}
        <span className="grow" />
        <button type="submit" className="btn primary" disabled={busy || !ok}>{submitLabel}</button>
      </div>
    </form>
  );
}

/** C：表でまとめて入れる。スプレッドシートからの貼り付けもここ */
function BulkTable({ ym, rows, setRows, room, busy, blankRow, toast, onSave }: {
  ym: string; rows: ItemDraft[]; setRows: (f: (r: ItemDraft[]) => ItemDraft[]) => void; room: number; busy: boolean;
  blankRow: () => ItemDraft; toast: (m: string) => void; onSave: (list: ItemDraft[]) => void;
}) {
  const used = rows.filter((r) => r.payee.trim() || r.amount.trim());
  const bad = used.filter((r) => !r.payee.trim() || num(r.amount) === 0);
  const sum = used.reduce((a, r) => a + num(r.amount), 0);
  const set = (i: number, k: keyof ItemDraft, x: string) => setRows((r) => r.map((row, j) => (j === i ? { ...row, [k]: x } : row)));
  const paste = (text: string, at?: number) => {
    const { rows: got, skipped } = parsePastedItems(text, ym);
    if (!got.length) { toast('貼り付けた中に、金額と内容のある行が見つかりませんでした'); return; }
    setRows((r) => {
      const keep = r.filter((x, j) => (at !== undefined && j < at) || x.payee.trim() || x.amount.trim());
      return [...keep, ...got.map((g) => ({ ...g, day: g.day || blankRow().day }))];
    });
    toast(`${got.length}行を入れました${skipped ? `（見出しなど${skipped}行は飛ばしました）` : ''}`);
  };
  // 表のマスに複数行・タブ入りの文字を貼ったら、行に分けて入れる
  const onPaste = (e: React.ClipboardEvent, i: number) => {
    const text = e.clipboardData.getData('text');
    if (!/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    paste(text, i);
  };
  return (
    <div className="ex-bulk">
      <label className="field ex-paste">
        <span>スプレッドシートやメモからまとめて貼り付け <small className="sub">（日付・科目・内容・金額・資料。列の順番はばらばらで大丈夫）</small></span>
        <textarea className="in" rows={2} placeholder={'例）12/3　コピー用紙 アスクル　3,300　領収書\n（Excel・Googleスプレッドシートの行をコピーしてここに貼る）'}
          onPaste={(e) => { e.preventDefault(); paste(e.clipboardData.getData('text')); }}
          onChange={(e) => { if (/\n.*\S/.test(e.target.value)) { paste(e.target.value); e.target.value = ''; } }} />
      </label>
      <div className="ex-tbl" role="table" aria-label="まとめて入れる経費">
        <div className="ex-tr ex-th" role="row">
          <span role="columnheader">日付</span><span role="columnheader">科目</span><span role="columnheader">支払内容／支払先</span>
          <span role="columnheader">金額</span><span role="columnheader">資料</span><span />
        </div>
        {rows.map((r, i) => {
          const empty = !r.payee.trim() && !r.amount.trim();
          const ng = !empty && (!r.payee.trim() || num(r.amount) === 0);
          return (
            <div key={i} className={`ex-tr${ng ? ' ng' : ''}`} role="row">
              <input className="in c-day" type="date" aria-label={`${i + 1}行目の日付`} value={r.day} onChange={(e) => set(i, 'day', e.target.value)} />
              <span className="c-cat">
                <select className="sel" aria-label={`${i + 1}行目の科目`} value={r.category} onChange={(e) => set(i, 'category', e.target.value)}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {r.category === 'その他' && <input className="in" aria-label={`${i + 1}行目のその他の科目名`} value={r.subject} onChange={(e) => set(i, 'subject', e.target.value)} maxLength={30} placeholder="科目名" />}
              </span>
              <input className="in c-payee" aria-label={`${i + 1}行目の支払内容`} value={r.payee} onChange={(e) => set(i, 'payee', e.target.value)} onPaste={(e) => onPaste(e, i)} maxLength={100} placeholder="例：コピー用紙　アスクル" />
              <input className="in num c-amt" inputMode="numeric" aria-label={`${i + 1}行目の金額`} value={r.amount} onChange={(e) => set(i, 'amount', e.target.value)} onPaste={(e) => onPaste(e, i)} placeholder="円" />
              <input className="in c-doc" aria-label={`${i + 1}行目の資料`} value={r.doc} onChange={(e) => set(i, 'doc', e.target.value)} maxLength={30} placeholder="領収書" list="ex-docs" />
              <button type="button" className="btn ghost tr-x" aria-label={`${i + 1}行目を消す`} onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>×</button>
            </div>
          );
        })}
      </div>
      <datalist id="ex-docs"><option value="領収書" /><option value="レシート" /><option value="納付依頼書" /><option value="請求書" /></datalist>
      <div className="row ex-form-a">
        <button type="button" className="btn ghost" onClick={() => setRows((r) => [...r, blankRow(), blankRow(), blankRow()])}>＋ 3行足す</button>
        <span className="grow sub">
          {used.length}件・<b className="num">{yen(sum)}</b>
          {bad.length > 0 && <span className="bad-t">　赤い行は内容か金額が空です</span>}
          {used.length > room && <span className="bad-t">　あと{room}行までです（用紙の行数）</span>}
        </span>
        <button type="button" className="btn primary" disabled={busy || !used.length || bad.length > 0 || used.length > room} onClick={() => onSave(used)}>
          まとめて追加{used.length ? `（${used.length}件）` : ''}
        </button>
      </div>
    </div>
  );
}

/** B：前の月の経費を選んで、日付をこの月に直して表に入れる */
function CopyPrev({ ym, prev, room, onLoad }: { ym: string; prev: ExpenseItem[]; room: number; onLoad: (sel: ExpenseItem[]) => void }) {
  const [on, setOn] = useState<Set<number>>(() => new Set(prev.map((p) => p.id)));
  const pm = Number(prev[0]?.ym.slice(5) ?? 0);
  if (!prev.length) return <p className="ex-empty" style={{ marginTop: 0 }}>前の月の経費はありません。</p>;
  const sel = prev.filter((p) => on.has(p.id));
  const toggle = (id: number) => setOn((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="ex-copy">
      <div className="row"><span className="sub grow">{pm}月の経費 {prev.length}件。写すものを選んでください（日付は{Number(ym.slice(5))}月の同じ日に直ります）</span>
        <button type="button" className="btn ghost sm" onClick={() => setOn(sel.length === prev.length ? new Set() : new Set(prev.map((p) => p.id)))}>{sel.length === prev.length ? 'すべて外す' : 'すべて選ぶ'}</button>
      </div>
      <ul className="ex-list ex-pick">
        {prev.map((it) => (
          <li key={it.id}>
            <label className="ex-row">
              <input type="checkbox" checked={on.has(it.id)} onChange={() => toggle(it.id)} />
              <span className="ex-t"><b>{it.payee}</b><small><span className="ex-cat">{it.category}</span>{md(it.day) ? `${md(it.day)} → ${md(moveDay(it.day, ym))}` : ''}</small></span>
              <span className="ex-amt num">{yen(it.amount)}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="row ex-form-a">
        {sel.length > room && <span className="bad-t sub">あと{room}行までです</span>}
        <span className="grow" />
        <button type="button" className="btn primary" disabled={!sel.length || sel.length > room} onClick={() => onLoad(sel)}>選んだ{sel.length}件を表に入れる</button>
      </div>
    </div>
  );
}

function FooterForm({ ym, month, defaultPerson, busy, onSubmit }: {
  ym: string; month: ExpenseMonth | null; defaultPerson: string; busy: boolean;
  onSubmit: (v: { settleDate: string | null; settleMethod: string | null; person: string }) => void;
}) {
  const [date, setDate] = useState(month?.settleDate ?? '');
  const [method, setMethod] = useState<string>(month?.settleMethod ?? '');
  const [person, setPerson] = useState(month?.person ?? defaultPerson);
  const dirty = (month?.settleDate ?? '') !== date || (month?.settleMethod ?? '') !== method || (month?.person ?? defaultPerson) !== person || !month;
  void ym;
  return (
    <details className="ex-foot">
      <summary>精算書の下の欄（精算日・精算方法・氏名）{month?.settleDate ? `：${md(month.settleDate)} ${month.settleMethod === 'bank' ? '銀行振込' : month.settleMethod === 'cash' ? '現金' : ''}` : ''}</summary>
      <div className="ex-grid" style={{ marginTop: 8 }}>
        <label className="field"><span>精算日</span><input className="in" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="field"><span>精算方法</span>
          <select className="sel" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="">（決めていない）</option><option value="bank">銀行振込</option><option value="cash">現金</option>
          </select>
        </label>
        <label className="field"><span>氏名</span><input className="in" value={person} onChange={(e) => setPerson(e.target.value)} maxLength={30} /></label>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
        <button type="button" className="btn primary" disabled={busy || !dirty} onClick={() => onSubmit({ settleDate: date || null, settleMethod: method || null, person })}>保存</button>
      </div>
    </details>
  );
}

// ===================== 旅費精算（1か月に1枚） =====================
type DiemDraft = { label: string; unit: string; count: string };
type TravelDraft = {
  appliedOn: string; dept: string; person: string; destination: string;
  schedule: TripStop[]; diem: DiemDraft[]; lodge: DiemDraft[];
  lines: { date: string; kind: string; memo: string; amount: string }[]; advance: string;
};
const dd = (l: DiemLine[]): DiemDraft[] => l.map((d) => ({ label: d.label, unit: String(d.unit), count: d.count ? String(d.count) : '' }));
const travelDraft = (t: Travel): TravelDraft => ({
  appliedOn: t.appliedOn ?? '', dept: t.dept, person: t.person, destination: t.destination,
  schedule: t.schedule.length ? t.schedule : [{ from: '', to: '', place: '', detail: '' }],
  diem: dd(t.diem), lodge: dd(t.lodge),
  lines: t.lines.length ? t.lines.map((l) => ({ ...l, amount: String(l.amount) })) : [{ date: '', kind: '', memo: '', amount: '' }],
  advance: t.advance ? String(t.advance) : '',
});
const toDiem = (l: DiemDraft[]): DiemLine[] => l.map((d) => ({ label: d.label, unit: num(d.unit), count: num(d.count) }));
const period = (t: Travel) => {
  const ds = t.schedule.flatMap((s) => [s.from, s.to]).filter(Boolean).sort();
  return ds.length ? (ds[0] === ds[ds.length - 1] ? md(ds[0]) : `${md(ds[0])}〜${md(ds[ds.length - 1])}`) : '';
};

export function TravelBoard({ ym, today, travel, defaults, usualLines }: {
  ym: string; today: string; travel: Travel | null; defaults: { dept: string; person: string; diem: DiemLine[]; lodge: DiemLine[] }; usualLines: UsualLine[];
}) {
  const { run, pending, node } = useRun();
  const [open, setOpen] = useState(false);
  const blank: Travel = {
    ym, appliedOn: today.startsWith(ym) || today > `${ym}-31` ? today : `${ym}-01`, dept: defaults.dept, person: defaults.person, destination: '', schedule: [],
    diem: defaults.diem.length ? defaults.diem : DIEM_PRESETS.slice(0, 2).map((d) => ({ ...d, count: 0 })),
    lodge: defaults.lodge, lines: [], advance: 0,
  };
  const t = travel ?? blank;
  const tt = travelTotals(t);
  return (
    <>
      {travel && !open && (
        <div className="ex-row tr-item" style={{ borderTop: 0 }}>
          <span className="ex-d num">{Number(ym.slice(5))}月</span>
          <span className="ex-t"><b>{travel.destination || '（出張先なし）'}</b><small>{[period(travel), `出張${travel.schedule.length}件`, travel.person].filter(Boolean).join('・')}</small></span>
          <span className="ex-amt num">{yen(tt.net)}</span>
          <button type="button" className="btn ghost tk-edit" onClick={() => setOpen(true)}>編集</button>
        </div>
      )}
      {!travel && !open && (
        <div className="row">
          <span className="sub grow">この月の旅費精算書はまだありません。その月の出張をまとめて1枚に書きます。</span>
          <button type="button" className="btn" onClick={() => setOpen(true)}>＋ 旅費精算書を作る</button>
        </div>
      )}
      {open && (
        <div className="tk-form">
          <TravelForm key={ym} initial={t} busy={pending} usual={usualLines}
            onSave={(v) => run(() => saveTravelAction({ ...v, ym, diem: toDiem(v.diem), lodge: toDiem(v.lodge) }), () => setOpen(false))}
            onCancel={() => setOpen(false)}
            onDelete={travel ? () => { if (window.confirm(`${Number(ym.slice(5))}月の旅費精算書を消しますか？`)) run(() => deleteTravelAction(ym), () => setOpen(false)); } : undefined} />
        </div>
      )}
      {node}
    </>
  );
}

function DiemRows({ title, rows, presets, onChange, listId }: {
  title: string; rows: DiemDraft[]; presets: { label: string; unit: number }[]; listId: string; onChange: (r: DiemDraft[]) => void;
}) {
  const set = (i: number, k: keyof DiemDraft, x: string) => {
    const next = rows.map((d, j) => (j === i ? { ...d, [k]: x } : d));
    // いつもの名前を選んだら単価も入れる
    if (k === 'label') { const p = presets.find((q) => q.label === x); if (p && p.unit && !num(next[i].unit)) next[i] = { ...next[i], unit: String(p.unit) }; }
    onChange(next);
  };
  return (
    <div className="tr-diem-sec">
      <datalist id={listId}>{presets.map((p) => <option key={p.label} value={p.label} />)}</datalist>
      <span className="tr-k">{title}</span>
      {rows.map((d, i) => (
        <div key={i} className="tr-row tr-diem">
          <label className="field tr-wide"><span>名前</span><input className="in" list={listId} value={d.label} onChange={(e) => set(i, 'label', e.target.value)} maxLength={30} /></label>
          <label className="field"><span>単価</span><input className="in num" inputMode="numeric" value={d.unit} onChange={(e) => set(i, 'unit', e.target.value)} /></label>
          <label className="field"><span>数</span><input className="in num" inputMode="decimal" value={d.count} onChange={(e) => set(i, 'count', e.target.value)} placeholder="0" /></label>
          <b className="num tr-amt">{yen(num(d.unit) * num(d.count))}</b>
          <button type="button" className="btn ghost tr-x" aria-label={`${title}の${i + 1}行目を消す`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      {rows.length < MAX_DIEM && <button type="button" className="btn ghost tr-add" onClick={() => onChange([...rows, { label: '', unit: '', count: '' }])}>＋ 行を足す</button>}
    </div>
  );
}

function TravelForm({ initial, busy, usual, onSave, onCancel, onDelete }: { initial: Travel; busy: boolean; usual: UsualLine[]; onSave: (v: TravelDraft) => void; onCancel: () => void; onDelete?: () => void }) {
  const [v, setV] = useState(() => travelDraft(initial));
  const set = <K extends keyof TravelDraft>(k: K, x: TravelDraft[K]) => setV((o) => ({ ...o, [k]: x }));
  const setStop = (i: number, k: keyof TripStop, x: string) => set('schedule', v.schedule.map((s, j) => (j === i ? { ...s, [k]: x } : s)));
  const setLine = (i: number, k: keyof TripLine, x: string) => set('lines', v.lines.map((s, j) => (j === i ? { ...s, [k]: x } : s)));
  const tt = useMemo(() => travelTotals({
    diem: toDiem(v.diem), lodge: toDiem(v.lodge),
    lines: v.lines.map((l) => ({ date: l.date, kind: l.kind, memo: l.memo, amount: num(l.amount) })), advance: num(v.advance),
  }), [v]);
  return (
    <form className="tr-form" onSubmit={(e) => { e.preventDefault(); onSave(v); }}>
      <div className="ex-grid">
        <label className="field"><span>申請日</span><input className="in" type="date" value={v.appliedOn} onChange={(e) => set('appliedOn', e.target.value)} /></label>
        <label className="field"><span>所属（なければ空で）</span><input className="in" value={v.dept} onChange={(e) => set('dept', e.target.value)} maxLength={50} /></label>
        <label className="field"><span>氏名</span><input className="in" value={v.person} onChange={(e) => set('person', e.target.value)} maxLength={30} /></label>
        <label className="field ex-wide"><span>出張先</span><input className="in" value={v.destination} onChange={(e) => set('destination', e.target.value)} maxLength={100} placeholder="例：京都・大阪・東京都内" /></label>
      </div>

      <h4 className="tr-h">出張スケジュール <small className="sub">{MAX_SCHEDULE}行まで</small></h4>
      <div className="tr-rows">
        {v.schedule.map((s, i) => (
          <div key={i} className="tr-row tr-stop">
            <label className="field"><span>から</span><input className="in" type="date" value={s.from} onChange={(e) => setStop(i, 'from', e.target.value)} /></label>
            <label className="field"><span>まで</span><input className="in" type="date" value={s.to} onChange={(e) => setStop(i, 'to', e.target.value)} /></label>
            <label className="field tr-wide"><span>訪問先</span><input className="in" value={s.place} onChange={(e) => setStop(i, 'place', e.target.value)} maxLength={50} placeholder="例：東京都内" /></label>
            <label className="field tr-wide2"><span>日程及び内容</span><input className="in" value={s.detail} onChange={(e) => setStop(i, 'detail', e.target.value)} maxLength={100} placeholder="例：旅費規程に定める日帰り出張" /></label>
            <button type="button" className="btn ghost tr-x" aria-label={`${i + 1}行目を消す`} onClick={() => set('schedule', v.schedule.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
      </div>
      {v.schedule.length < MAX_SCHEDULE && <button type="button" className="btn ghost tr-add" onClick={() => set('schedule', [...v.schedule, { from: '', to: '', place: '', detail: '' }])}>＋ 行を足す</button>}

      <h4 className="tr-h">日当 <small className="sub">数を入れた行だけ用紙に書きます</small></h4>
      <DiemRows title="出張日当" rows={v.diem} presets={DIEM_PRESETS} listId={`diem-${initial.ym}`} onChange={(r) => set('diem', r)} />
      <DiemRows title="宿泊日当" rows={v.lodge} presets={LODGE_PRESETS} listId={`lodge-${initial.ym}`} onChange={(r) => set('lodge', r)} />

      <h4 className="tr-h">交通費その他出張中の支出 <small className="sub">{MAX_LINES}行まで</small></h4>
      <datalist id={`kinds-${initial.ym}`}>{TRAVEL_KINDS.map((k) => <option key={k} value={k} />)}</datalist>
      {usual.length > 0 && v.lines.length < MAX_LINES && (
        <div className="ex-chips" aria-label="よく使う交通費">
          <span className="sub">よく使う：</span>
          {usual.map((u) => (
            <button key={u.kind + u.memo} type="button" className="ex-chip" onClick={() => set('lines', [...v.lines.filter((l) => l.memo || l.amount), { date: '', kind: u.kind, memo: u.memo, amount: String(u.amount) }])}>
              {u.memo}<small className="num">{yen(u.amount)}</small>
            </button>
          ))}
        </div>
      )}
      <label className="field ex-paste">
        <span>まとめて貼り付け <small className="sub">（日付・区分・摘要・金額。交通系ICの利用履歴やスプレッドシートの行をコピーして）</small></span>
        <textarea className="in" rows={2} placeholder={'例）12/4　鉄道　出町柳 → 京橋　580'}
          onPaste={(e) => {
            e.preventDefault();
            const got = parsePastedLines(e.clipboardData.getData('text'), initial.ym);
            if (got.length) set('lines', [...v.lines.filter((l) => l.memo || l.amount), ...got].slice(0, MAX_LINES));
          }} />
      </label>
      <div className="tr-rows">
        {v.lines.map((l, i) => (
          <div key={i} className="tr-row tr-line">
            <label className="field"><span>日付</span><input className="in" type="date" value={l.date} onChange={(e) => setLine(i, 'date', e.target.value)} /></label>
            <label className="field"><span>区分</span><input className="in" list={`kinds-${initial.ym}`} value={l.kind} onChange={(e) => setLine(i, 'kind', e.target.value)} maxLength={20} placeholder="鉄道" /></label>
            <label className="field tr-wide"><span>摘要</span><input className="in" value={l.memo} onChange={(e) => setLine(i, 'memo', e.target.value)} maxLength={100} placeholder="例：出町柳 → 京橋 → 西長堀" /></label>
            <label className="field tr-money"><span>金額（円）</span><input className="in num" inputMode="numeric" value={l.amount} onChange={(e) => setLine(i, 'amount', e.target.value)} /></label>
            <button type="button" className="btn ghost tr-x" aria-label={`${i + 1}行目を消す`} onClick={() => set('lines', v.lines.filter((_, j) => j !== i))}>×</button>
          </div>
        ))}
      </div>
      {v.lines.length < MAX_LINES && <button type="button" className="btn ghost tr-add" onClick={() => set('lines', [...v.lines, { date: '', kind: '', memo: '', amount: '' }])}>＋ 行を足す</button>}

      <div className="tr-total">
        <div><span>日当・宿泊日当合計</span><b className="num">{yen(tt.allowance)}</b></div>
        <div><span>交通費その他</span><b className="num">{yen(tt.lines)}</b></div>
        <label className="field"><span>仮払金（円）</span><input className="in num" inputMode="numeric" value={v.advance} onChange={(e) => set('advance', e.target.value)} placeholder="0" /></label>
        <div className="tr-net"><span>差引支払額</span><b className="num">{yen(tt.net)}</b></div>
      </div>

      <div className="row" style={{ justifyContent: 'space-between' }}>
        {onDelete ? <button type="button" className="btn ghost bad-t" onClick={onDelete} disabled={busy}>この月の旅費精算書を消す</button> : <span />}
        <span className="row">
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>やめる</button>
          <button type="submit" className="btn primary" disabled={busy}>保存</button>
        </span>
      </div>
    </form>
  );
}

export function RotateExpenseSecret() {
  return <ActionButton className="btn ghost" confirmText="合言葉を作り直すと、今のスクリプトは使えなくなります。作り直しますか？" action={rotateExpenseSecretAction}>合言葉を作り直す</ActionButton>;
}
