'use client';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createSlotsAction, updateSlotAction, deleteSlotsAction } from '@/app/actions';
import { useToast } from '@/components/Toast';
import { call, timedOut } from '@/lib/call';
import { LedgerBrief } from '@/components/LedgerBrief';
import type { DayBrief } from '@/lib/brief';
import styles from './SlotBoard.module.css';

const hm = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const STEPS: number[] = []; for (let x = 300; x <= 1740; x += 15) STEPS.push(x);
const PRESETS = [
  { name: '午前', start: 540, end: 720 },
  { name: '午後', start: 780, end: 1080 },
  { name: '1日', start: 540, end: 1080 },
];
type R = { ok: true; message?: string } | { ok: false; error: string };
export type DayInfo = { brief: DayBrief | null; tasks: { title: string; at: number | null; who: string | null; note: boolean; done: boolean }[] };
export type SlotRow = { id: number; date: string; start: number; end: number; capacity: number; label: string; filled: number; names: string[] };

function TimeSel({ value, onChange, label, min }: { value: number; onChange: (v: number) => void; label: string; min?: number }) {
  return <select className="sel" aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))}>
    {STEPS.filter((x) => min === undefined ? x < 1740 : x > min).map((x) => <option key={x} value={x}>{hm(x)}</option>)}
  </select>;
}

export function SlotBoard({ storeId, year, month, slots, info, ledgerAt, today, published }: { storeId: number; year: number; month: number; slots: SlotRow[]; info: Record<string, DayInfo>; ledgerAt: string | null; today: string; published: boolean }) {
  const nd = new Date(year, month, 0).getDate();
  const key = (d: number) => `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const wd = (d: number) => new Date(year, month - 1, d).getDay();
  const [label, setLabel] = useState('出荷');
  const [start, setStart] = useState(780);
  const [end, setEnd] = useState(1080);
  const [cap, setCap] = useState(3);
  const [days, setDays] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<SlotRow | null>(null);
  const [filter, setFilter] = useState<'all' | 'open' | 'full' | 'over'>('all');
  const [look, setLook] = useState<string | null>(null); // 中身を見ている日（最後に押した日）
  const [pending, startT] = useTransition();
  const [toast] = useToast();
  const router = useRouter();
  const run = (fn: () => Promise<R>, after?: () => void) => startT(async () => {
    const r = await call(fn);
    toast(r.ok ? r.message ?? '完了しました' : r.error);
    if (r.ok) after?.();
    else if (!timedOut(r)) router.refresh();
  });
  const pick = (f: (d: number) => boolean) => setDays(new Set(Array.from({ length: nd }, (_, i) => i + 1).filter(f).map(key)));
  const toggle = (k: string) => { setLook(k); setDays((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; }); };
  const byDay = useMemo(() => {
    const m = new Map<string, SlotRow[]>();
    for (const s of slots) m.set(s.date, [...(m.get(s.date) ?? []), s]);
    return m;
  }, [slots]);
  const lead = wd(1);
  const sortedDays = useMemo(() => [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, rows]) => [d, [...rows].sort((a,b)=>a.start-b.start || a.end-b.end || a.id-b.id)] as const), [byDay]);
  const stats = useMemo(() => ({ open: slots.filter(s => s.filled < s.capacity).length, full: slots.filter(s=>s.filled===s.capacity).length, over: slots.filter(s=>s.filled>s.capacity).length }), [slots]);
  const visibleDays = sortedDays.map(([d,xs]) => [d, xs.filter(s => filter === 'all' || (filter === 'open' && s.filled < s.capacity) || (filter === 'full' && s.filled === s.capacity) || (filter === 'over' && s.filled > s.capacity))] as const).filter(([,xs])=>xs.length);
  const toggleWeekday = (n: number) => setDays(old => {
    const next = new Set(old), dates = Array.from({length:nd}, (_,i)=>i+1).filter(d=>wd(d)===n).map(key);
    const all = dates.every(d=>next.has(d));
    for (const d of dates) { if (all) next.delete(d); else next.add(d); }
    return next;
  });
  const weekdaySelected = (n:number) => Array.from({length:nd},(_,i)=>i+1).filter(d=>wd(d)===n).every(d=>days.has(key(d)));
  const showDate = (d:string) => `${month}/${Number(d.slice(8))}（${WD[wd(Number(d.slice(8)))]}）`;
  const labelText = label.trim() || '枠';
  return (
    <div className={styles.board}>
      <div className={styles.summary} aria-label={`${month}月の枠の状況`}>
        <div className={styles.metric}><span>設定済みの日</span><strong>{sortedDays.length}<small>日</small></strong></div>
        <div className={styles.metric}><span>設定枠</span><strong>{slots.length}<small>枠</small></strong></div>
        <button className={`${styles.metric} ${styles.open}`} type="button" aria-pressed={filter==='open'} onClick={()=>setFilter(filter==='open'?'all':'open')}><span>空きあり</span><strong>{stats.open}<small>枠</small></strong></button>
        <button className={`${styles.metric} ${styles.full}`} type="button" aria-pressed={filter==='full'} onClick={()=>setFilter(filter==='full'?'all':'full')}><span>満員</span><strong>{stats.full}<small>枠</small></strong></button>
        <button className={`${styles.metric} ${styles.over}`} type="button" aria-pressed={filter==='over'} onClick={()=>setFilter(filter==='over'?'all':'over')}><span>定員超過</span><strong>{stats.over}<small>枠</small></strong></button>
      </div>
      <div className={`card ${styles.create}`}>
        <div className={styles.sectionHead}><div><h2>枠を追加する</h2><p>曜日の一括指定でも、個別の日付だけでも作成できます。</p></div><span className={styles.count}>{days.size}日 選択中</span></div>
        <div className={styles.layout}>
          <div className={styles.dates}>
            <h3><span>1</span> 日付を選ぶ</h3>
            <div className={styles.quick} aria-label="日付の一括選択">
              <button type="button" className="btn" onClick={() => pick((d) => wd(d) >= 1 && wd(d) <= 5)}>平日</button>
              <button type="button" className="btn" onClick={() => pick((d) => wd(d) === 0 || wd(d) === 6)}>土日</button>
              <button type="button" className="btn" onClick={() => pick(() => true)}>すべて</button>
              <button type="button" className="btn ghost" onClick={() => setDays(new Set())}>解除</button>
            </div>
            <p className={styles.hint}>曜日ボタンを押すと、その曜日をまとめて選べます。</p>
            <div className={styles.calendar}>
              {WD.map((w, i) => <button key={w} type="button" aria-label={`${w}曜日を一括選択`} aria-pressed={weekdaySelected(i)} onClick={()=>toggleWeekday(i)} className={`${styles.weekday}${i===0?' '+styles.sun:i===6?' '+styles.sat:''}`}>{w}</button>)}
              {Array.from({ length: lead }, (_, i) => <div key={'b' + i} />)}
              {Array.from({ length: nd }, (_, i) => i + 1).map((d) => {
                const k = key(d), selected = days.has(k), rows=byDay.get(k)??[], it = info[k], b = it?.brief;
                const vacant = rows.filter(s=>s.filled<s.capacity).length, over=rows.filter(s=>s.filled>s.capacity).length;
                const late = !!b && [...b.ins, ...b.outs].some((x) => x.late);
                return <button key={k} type="button" className={`${styles.date}${selected?' '+styles.selected:''}${look===k?' '+styles.look:''}${k===today?' '+styles.today:''}`} aria-label={`${month}月${d}日（${WD[wd(d)]}）${rows.length?`・${rows.length}枠、空き${vacant}枠${over?`、定員超過${over}枠`:''}`:'・未設定'}`} aria-pressed={selected} onClick={() => toggle(k)} title={[b ? `入荷${b.ins.length}件・出荷${b.outs.length}件${late ? '（遅れあり）' : ''}` : '', ...(it?.tasks ?? []).map((t) => t.title)].filter(Boolean).join('\n') || undefined}>
                  <span className={styles.daytop}><b className={wd(d)===0?styles.sun:wd(d)===6?styles.sat:undefined}>{d}</b>{selected?<span aria-hidden="true">✓</span>:k===today?<span className={styles.todayLabel}>今日</span>:null}</span>
                  <span className={styles.daycount}>{rows.length?`${rows.length}枠`:'枠なし'}</span>
                  {rows.length>0 && <span className={`${styles.daystatus} ${over?styles.overText:vacant?styles.openText:styles.fullText}`}>{over?`超${over}`:vacant?`空${vacant}`:'満員'}</span>}
                  {(b || (it?.tasks.length ?? 0)>0) && <span className={styles.events}>{b&&b.ins.length>0&&<i className={late?styles.late:styles.incoming}>入{b.ins.length}</i>}{b&&b.outs.length>0&&<i className={late?styles.late:styles.outgoing}>出{b.outs.length}</i>}{(it?.tasks.length??0)>0&&<i className={styles.task}>予{it!.tasks.length}</i>}</span>}
                </button>;
              })}
            </div>
            <p className={styles.hint}>空＝空きあり、超＝定員超過、入／出＝入荷／出荷、予＝予定。日付は個別に選択・解除できます。</p>
          </div>
          <div className={styles.settings}>
            <h3><span>2</span> 枠の内容を設定</h3>
            <label className={styles.field} htmlFor="sl-label"><span>作業名</span><input id="sl-label" className="in" value={label} maxLength={20} onChange={(e) => setLabel(e.target.value)} placeholder="例：出荷" /></label>
            <div className={styles.field}><span>時間帯</span><div className={styles.presets}>{PRESETS.map(p=><button key={p.name} type="button" aria-pressed={start===p.start&&end===p.end} className="btn" onClick={()=>{setStart(p.start);setEnd(p.end)}}><b>{p.name}</b><small>{hm(p.start)}〜{hm(p.end)}</small></button>)}</div>
              <div className={styles.timeRange}><TimeSel label="始まり" value={start} onChange={(v)=>{setStart(v);if(end<=v)setEnd(Math.min(1740,v+60))}}/><span>〜</span><TimeSel label="終わり" value={end} min={start} onChange={setEnd}/></div>
            </div>
            <label className={styles.field} htmlFor="sl-cap"><span>定員（何人まで）</span><span className={styles.capacity}><input id="sl-cap" className="in num" type="number" min={1} max={99} value={cap} onChange={e=>setCap(Math.max(1,Math.min(99,Number(e.target.value)||1)))}/> 人まで</span></label>
            <div className={styles.preview} aria-live="polite"><span>追加内容</span><b>{labelText}　{hm(start)}〜{hm(end)}　{cap}人まで</b><small>{days.size?`${days.size}日分に新しい枠を追加（既存枠は上書きしません）`:'カレンダーから追加する日を選択してください'}</small></div>
            <button className={`btn primary ${styles.createButton}`} disabled={pending||!days.size||end<=start} onClick={()=>run(()=>createSlotsAction(storeId,[...days].sort(),start,end,cap,label),()=>setDays(new Set()))}>{days.size?`${days.size}日分の枠を追加`:'日付を選んでください'}</button>
          </div>
        </div>
        {look && <DayDetail date={look} info={info[look]} ledgerAt={ledgerAt} today={today} slots={byDay.get(look)??[]} onClose={()=>setLook(null)}/>}
      </div>
      <section className={styles.existing}>
        <div className={styles.sectionHead}><div><h2>{month}月の設定済み枠 <small className={published?styles.published:styles.unpublished}>{published?'公開済':'未公開'}</small></h2><p>日付別に定員・公開済みシフトからの割当・空き・担当者を確認できます。割当は時間帯全体の人員充足を保証しません。</p></div>
          <label className={styles.filter}>表示 <select className="sel" aria-label="枠の表示絞り込み" value={filter} onChange={e=>setFilter(e.target.value as typeof filter)}><option value="all">すべて ({slots.length})</option><option value="open">空きあり ({stats.open})</option><option value="full">満員 ({stats.full})</option><option value="over">定員超過 ({stats.over})</option></select></label>
        </div>
        {!slots.length?<div className="empty"><b>まだ枠がありません</b>上の「枠を追加する」から作成できます。</div>:!visibleDays.length?<div className="empty"><b>該当する枠がありません</b><button className="btn" onClick={()=>setFilter('all')}>すべての枠を表示</button></div>:
          <div className={styles.groups}>{visibleDays.map(([d,xs])=><section key={d} className={`card ${styles.group}`}>
            <div className={styles.groupHead}><h3>{showDate(d)} {d===today&&<small>今日</small>}</h3><span>{xs.length}枠</span></div>
            {xs.map(s=>{const open=s.capacity-s.filled;return <article key={s.id} className={styles.slot}>
              {edit?.id===s.id?<div className={styles.editForm}><label>作業名<input className="in" aria-label="編集 作業名" value={edit.label} maxLength={20} onChange={e=>setEdit({...edit,label:e.target.value})}/></label><label>時間帯<span className={styles.timeRange}><TimeSel label="編集 始まり" value={edit.start} onChange={v=>setEdit({...edit,start:v,end:edit.end<=v?Math.min(1740,v+60):edit.end})}/>〜<TimeSel label="編集 終わり" value={edit.end} min={edit.start} onChange={v=>setEdit({...edit,end:v})}/></span></label><label>定員<input className="in num" aria-label="編集 定員" type="number" min={1} max={99} value={edit.capacity} onChange={e=>setEdit({...edit,capacity:Math.max(1,Math.min(99,Number(e.target.value)||1))})}/></label></div>:<div className={styles.slotTitle}><strong className="num">{hm(s.start)}〜{hm(s.end)}</strong><span>{s.label||'作業名なし'}</span></div>}
              <div className={styles.occupancy}><div><b className="num"><small>割当 </small>{s.filled}<small> / {s.capacity}人</small></b><span className={`${styles.statusPill} ${open>0?styles.open:open<0?styles.over:styles.full}`}>{open>0?`空き ${open}人`:open<0?`定員超過 ${-open}人`:'満員'}</span></div><div role="progressbar" aria-label="公開済みの割当数" aria-valuemin={0} aria-valuemax={s.capacity} aria-valuenow={Math.min(s.capacity,s.filled)} className={styles.progress}><i style={{width:`${Math.min(100,s.filled/s.capacity*100)}%`}} className={open<0?styles.overBar:undefined}/></div></div>
              <div className={styles.people}><span>公開済みの割当者</span><b>{s.names.join('、')||'未配置'}</b></div>
              <div className={styles.slotActions}>{edit?.id===s.id?<><button className="btn" onClick={()=>setEdit(null)}>取消</button><button className="btn primary" disabled={pending||edit.end<=edit.start} onClick={()=>run(()=>updateSlotAction(s.id,edit.start,edit.end,edit.capacity,edit.label),()=>setEdit(null))}>保存</button></>:<><button className="btn" onClick={()=>setEdit(s)}>編集</button><button className="btn ghost danger" disabled={pending} onClick={()=>run(()=>deleteSlotsAction([s.id]))}>削除</button></>}</div>
            </article>})}
          </section>)}</div>}
      </section>
    </div>
  );
}

/** 押した日の入荷・出荷とやること（枠を作るときの参考） */
function DayDetail({ date, info, ledgerAt, today, slots, onClose }: { date: string; info?: DayInfo; ledgerAt: string | null; today: string; slots: SlotRow[]; onClose: () => void }) {
  const [y, m, d] = date.split('-').map(Number);
  const tasks = info?.tasks ?? [];
  return (
    <div className="slot-day">
      <div className="row"><b>{m}/{d}({WD[new Date(y, m - 1, d).getDay()]}) の中身</b><span className="grow" /><button type="button" className="btn ghost" onClick={onClose}>閉じる</button></div>
      {slots.length > 0 && <div className="sub">作ってある枠：{slots.map((s) => `${s.label ? s.label + ' ' : ''}${hm(s.start)}〜${hm(s.end)}（${s.filled}/${s.capacity}人）`).join('、')}</div>}
      <div className="slot-day-g">
        <div>
          {!ledgerAt ? <p className="sub" style={{ margin: 0 }}>受発注台帳がまだ届いていないため、入荷・出荷は出せません。</p>
            : date < today ? <p className="sub" style={{ margin: 0 }}>過ぎた日の入荷・出荷は出しません。</p>
            : <LedgerBrief brief={info?.brief ?? null} date={date} receivedAt={new Date(ledgerAt)} />}
        </div>
        <div>
          <div className="brief-h"><b>やること</b><span className="sub">予定表</span></div>
          {!tasks.length ? <p className="sub" style={{ margin: 0 }}>予定表に書かれた予定はありません。</p> : (
            <ul className="slot-tasks">
              {tasks.map((t, i) => (
                <li key={i} className={t.done ? 'done' : ''}>
                  {t.at !== null && <span className="num">{hm(t.at)} </span>}<span>{t.title}</span>
                  {(t.who || t.note || t.done) && <span className="sub">{[t.who && `${t.who}さん`, t.note && 'メモ', t.done && '済'].filter(Boolean).join('・')}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
