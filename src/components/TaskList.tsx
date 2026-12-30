'use client';
import { useEffect, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { toggleTaskAction, taskProgressAction } from '@/app/actions';
import { useToast } from './Toast';
import { call } from '@/lib/call';
import { Linkify } from './Linkify';
import { taskLabel } from '@/lib/task-label';

// 予定表の1件（画面に渡す形）
export type TaskItem = {
  id: number; staffId: number | null; kind: 'task' | 'note'; title: string; note: string | null; atMin: number | null;
  firstDate: string; date: string; doneAt: string | null; doneBy: string | null; staffName: string | null;
  files?: { id: number; name: string; mime: string; size: number }[];
  progress?: string | null; progressBy?: string | null; progressAt?: string | null; // 「途中」と引き継ぎのメモ
};
export const fileUrl = (id: number) => `/api/task-files/${id}`;
const kb = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1000))}KB`);

/** 添付（画像は小さく並べて、押すと大きく。PDFは名前を押すと開く） */
export function TaskFiles({ files, onRemove, busy }: { files: NonNullable<TaskItem['files']>; onRemove?: (id: number) => void; busy?: boolean }) {
  const [big, setBig] = useState<number | null>(null);
  if (!files.length) return null;
  const imgs = files.filter((f) => f.mime.startsWith('image/'));
  const docs = files.filter((f) => !f.mime.startsWith('image/'));
  const shown = imgs.find((f) => f.id === big);
  return (
    <div className="tk-files">
      {imgs.length > 0 && (
        <div className="tk-imgs">
          {imgs.map((f) => (
            <span key={f.id} className="tk-img">
              <button type="button" onClick={() => setBig(f.id)} aria-label={`${f.name}を大きく見る`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileUrl(f.id)} alt={f.name} loading="lazy" />
              </button>
              {onRemove && <button type="button" className="tk-file-x" disabled={busy} onClick={() => onRemove(f.id)} aria-label={`${f.name}を外す`}>×</button>}
            </span>
          ))}
        </div>
      )}
      {docs.map((f) => (
        <span key={f.id} className="tk-doc">
          <a href={fileUrl(f.id)} target="_blank" rel="noopener"><span aria-hidden="true">📄</span> {f.name} <small className="sub">{kb(f.size)}</small></a>
          {onRemove && <button type="button" className="tk-file-x" disabled={busy} onClick={() => onRemove(f.id)} aria-label={`${f.name}を外す`}>×</button>}
        </span>
      ))}
      {shown && createPortal(
        <div className="tk-light" role="dialog" aria-modal="true" aria-label={shown.name} onClick={() => setBig(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={fileUrl(shown.id)} alt={shown.name} />
          <div className="tk-light-bar" onClick={(e) => e.stopPropagation()}>
            <a className="btn" href={fileUrl(shown.id)} target="_blank" rel="noopener">別の画面で開く</a>
            <button type="button" className="btn primary" onClick={() => setBig(null)}>閉じる</button>
          </div>
        </div>, document.body,
      )}
    </div>
  );
}
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const progTime = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
const doneTime = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** 1件の表示（チェック・時刻・内容・メモ・済の記録） */
export function TaskLine({ t, canCheck, onToggle, onProgress, busy, children }: {
  t: TaskItem; canCheck: boolean; onToggle?: (done: boolean) => void; onProgress?: (note: string | null) => void; busy?: boolean; children?: React.ReactNode;
}) {
  const done = !!t.doneAt;
  const partial = !done && !!t.progress;
  const marker=taskLabel(t.title);
  const [edit, setEdit] = useState(false);
  const [memo, setMemo] = useState(t.progress ?? '');
  useEffect(() => setMemo(t.progress ?? ''), [t.progress]);
  const canPartial = canCheck && !!onProgress && t.kind === 'task' && !done;
  return (
    <li className={`tk${done ? ' done' : ''}${partial ? ' partial' : ''}${t.kind === 'note' ? ' note' : ''}`}>
      {t.kind === 'task'
        ? <input type="checkbox" className="tk-cb" checked={done} disabled={!canCheck || busy} onChange={(e) => onToggle?.(e.target.checked)}
            aria-label={`${t.title}を${done ? '未に戻す' : '済にする'}`} />
        : <span className="tk-dot" aria-hidden="true">●</span>}
      <div className="tk-body">
        <div className="tk-title">
          {t.atMin !== null && <span className="tk-at num">{hm(t.atMin)}</span>}
          {marker.dot&&<span className="tk-tag" style={{fontWeight:700}}>DOTの指示</span>}
          {marker.urgent&&<span className="tk-tag part" style={{color:"#991b1b",background:"#fee2e2"}}>緊急</span>}
          <span className="tk-text"><Linkify text={marker.text} /></span>
          {t.kind === 'note' && <span className="tk-tag">予定・連絡</span>}
          {t.firstDate < t.date && <span className="tk-tag carry">{md(t.firstDate)}から</span>}
          {partial && <span className="tk-tag part">途中</span>}
        </div>
        {t.note && <div className="tk-note"><Linkify text={t.note} /></div>}
        {!!t.files?.length && <TaskFiles files={t.files} />}
        {t.progress && !edit && (
          <div className={`tk-prog${done ? ' was' : ''}`}>
            <b>{done ? '途中のメモ' : '途中'}</b>{t.progressBy || t.progressAt ? <small>（{[t.progressAt && progTime(t.progressAt), t.progressBy].filter(Boolean).join(' ')}）</small> : null}
            <span><Linkify text={t.progress} /></span>
          </div>
        )}
        {edit && (
          <form className="tk-prog-f" onSubmit={(e) => { e.preventDefault(); if (memo.trim()) { onProgress!(memo); setEdit(false); } }}>
            <textarea className="in" rows={2} autoFocus value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={500}
              placeholder="どこまでやったか・何が残っているか（例：梱包まで済み。書類が届いたら発送）" aria-label="途中のメモ" />
            <div className="row">
              <button type="submit" className="btn primary sm" disabled={busy || !memo.trim()}>途中にする</button>
              {t.progress && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => { onProgress!(null); setEdit(false); }}>途中をやめる</button>}
              <button type="button" className="btn ghost sm" onClick={() => { setEdit(false); setMemo(t.progress ?? ''); }}>やめる</button>
            </div>
          </form>
        )}
        {canPartial && !edit && (
          <button type="button" className="tk-part-btn" disabled={busy} onClick={() => setEdit(true)}>{t.progress ? '途中のメモを直す' : '途中（メモを残す）'}</button>
        )}
        {done && <div className="tk-done">済{t.doneBy ? ` ${t.doneBy}` : ''} {doneTime(t.doneAt!)}</div>}
      </div>
      {children}
    </li>
  );
}

/** スタッフ向け：全体＋自分の作業。チェックすると済になる。meId を渡すと、ほかの人の作業も名前ごとに（見るだけで）出す */
export function TaskList({ items, canCheck, empty, meId }: { items: TaskItem[]; canCheck: boolean; empty?: string; meId?: number }) {
  const [list, setList] = useState(items);
  useEffect(() => setList(items), [items]);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<number | null>(null);
  const [toast, node] = useToast();
  const router = useRouter();
  const progress = (t: TaskItem, note: string | null) => {
    setBusy(t.id);
    setList((l) => l.map((x) => (x.id === t.id ? { ...x, progress: note, progressBy: note ? 'あなた' : null, progressAt: note ? new Date().toISOString() : null, doneAt: note ? null : x.doneAt } : x)));
    start(async () => {
      const r = await call(() => taskProgressAction(t.id, note));
      toast(r.ok ? r.message ?? '' : r.error);
      if (!r.ok) { setList(items); router.refresh(); }
      setBusy(null);
    });
  };
  const toggle = (t: TaskItem, done: boolean) => {
    setBusy(t.id);
    setList((l) => l.map((x) => (x.id === t.id ? { ...x, doneAt: done ? new Date().toISOString() : null, doneBy: done ? 'あなた' : null } : x)));
    start(async () => {
      const r = await call(() => toggleTaskAction(t.id, done));
      if (!r.ok) { toast(r.error); setList(items); router.refresh(); }
      setBusy(null);
    });
  };
  if (!list.length) return empty ? <p className="sub" style={{ margin: 0 }}>{empty}</p> : null;
  const all = list.filter((t) => t.staffId === null);
  const mine = list.filter((t) => t.staffId !== null && (meId === undefined || t.staffId === meId));
  const others = meId === undefined ? [] : list.filter((t) => t.staffId !== null && t.staffId !== meId);
  const who = (t: TaskItem) => t.staffName ?? '（退職した人）';
  const names = [...new Set(others.map(who))];
  return (
    <>
      {all.length > 0 && <><div className="tk-h">全体</div><ul className="tks">{all.map((t) => <TaskLine key={t.id} t={t} canCheck={canCheck} busy={pending && busy === t.id} onToggle={(d) => toggle(t, d)} onProgress={(n) => progress(t, n)} />)}</ul></>}
      {mine.length > 0 && <><div className="tk-h">あなたの作業</div><ul className="tks">{mine.map((t) => <TaskLine key={t.id} t={t} canCheck={canCheck} busy={pending && busy === t.id} onToggle={(d) => toggle(t, d)} onProgress={(n) => progress(t, n)} />)}</ul></>}
      {names.map((n) => (
        <div key={n}><div className="tk-h">{n}さんの作業</div><ul className="tks">{others.filter((t) => who(t) === n).map((t) => <TaskLine key={t.id} t={t} canCheck={false} />)}</ul></div>
      ))}
      {node}
    </>
  );
}
