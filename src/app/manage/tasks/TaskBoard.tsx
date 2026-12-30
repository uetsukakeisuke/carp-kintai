'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { addTaskAction, updateTaskAction, deleteTaskAction, moveTasksAction, toggleTaskAction, taskProgressAction, addTaskFilesAction, deleteTaskFileAction } from '@/app/actions';
import { shrinkImage } from '@/lib/shrink-image';
import { TaskLine, TaskFiles, type TaskItem } from '@/components/TaskList';
import { useToast } from '@/components/Toast';
import { call, timedOut } from '@/lib/call';
import { taskLabel } from '@/lib/task-label';

type Person = { id: number; name: string; shift: string | null };
type Opt = { id: number; name: string };
const toMin = (v: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(v); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const toHm = (m: number | null) => (m === null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const ACCEPT = 'image/*,application/pdf';
const MAX_FILES = 6;
const MAX_BYTES = 4_000_000;
/** 選んだファイルを確かめて、写真は縮める。だめなものは理由を返す */
async function prepare(list: FileList | File[] | null, already: number): Promise<{ files: File[]; error: string | null }> {
  const picked = Array.from(list ?? []);
  if (!picked.length) return { files: [], error: null };
  if (already + picked.length > MAX_FILES) return { files: [], error: `添付は1つの予定に${MAX_FILES}件までです` };
  const out: File[] = [];
  for (const f of picked) {
    if (!(f.type.startsWith('image/') || f.type === 'application/pdf' || /\.pdf$/i.test(f.name))) return { files: [], error: `「${f.name}」は付けられません（写真・画像かPDFだけです）` };
    const g = await shrinkImage(f);
    if (!g) return { files: [], error: `「${f.name}」は画像として読めませんでした（iPhoneの写真なら「互換性優先」で撮るか、スクリーンショットにしてください）` };
    if (g.size > MAX_BYTES) return { files: [], error: `「${f.name}」が大きすぎます（4MBまで。PDFはページを減らすか、小さく保存し直してください）` };
    out.push(g);
  }
  return { files: out, error: null };
}
/** 貼り付け・ドロップで来たファイル。スクショは名前が「image.png」なので日時の名前にする */
function filesOf(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const list = dt.files?.length ? Array.from(dt.files) : Array.from(dt.items ?? []).filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter((f): f is File => !!f);
  const now = new Date(), p2 = (n: number) => String(n).padStart(2, '0');
  const stamp = `${p2(now.getMonth() + 1)}${p2(now.getDate())}_${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}`;
  return list.map((f, i) => (/^image\.\w+$/i.test(f.name) || !f.name
    ? new File([f], `スクリーンショット_${stamp}${list.length > 1 ? `_${i + 1}` : ''}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: f.type })
    : f));
}
/** ファイルをドラッグしているか（文字のドラッグでは反応しない） */
const dragsFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
/** ドロップ・貼り付けの受け口。右クリック→「貼り付け」が出るように、文字を入れられる枠にして、文字は入れさせない */
function DropPaste({ onFiles, disabled }: { onFiles: (f: File[]) => void; disabled?: boolean }) {
  const [over, setOver] = useState(false);
  return (
    <div className={`tk-drop${over ? ' over' : ''}`} contentEditable={!disabled} suppressContentEditableWarning role="textbox" aria-label="画像・PDFの貼り付け・ドロップ先"
      tabIndex={0}
      onBeforeInput={(e) => e.preventDefault()}
      onKeyDown={(e) => { if (!(e.ctrlKey || e.metaKey) && e.key !== 'Tab') e.preventDefault(); }}
      onPaste={(e) => { e.preventDefault(); const f = filesOf(e.clipboardData); if (f.length) onFiles(f); }}
      onDragOver={(e) => { if (dragsFiles(e)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); const f = filesOf(e.dataTransfer); if (f.length) onFiles(f); }}>
      <span contentEditable={false}>ここにドロップ／右クリック→貼り付け（Ctrl+V）</span>
    </div>
  );
}
const formOf = (files: File[]) => { const fd = new FormData(); for (const f of files) fd.append('files', f, f.name); return fd; };

export function TaskBoard(p: { storeId: number; date: string; today: string; items: TaskItem[]; people: Person[]; staff: Opt[]; leftovers: TaskItem[] }) {
  const [toast, node] = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [items, setItems] = useState(p.items);
  useEffect(() => setItems(p.items), [p.items]);
  const [editing, setEditing] = useState<number | null>(null);
  const [dotOnly,setDotOnly]=useState(false);

  const run = (fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>, after?: () => void) => start(async () => {
    const r = await call(fn);
    toast(r.ok ? r.message ?? '完了しました' : r.error);
    if (r.ok) after?.();
    else if (!timedOut(r)) router.refresh();
  });
  const toggle = (t: TaskItem, done: boolean) => {
    setItems((l) => l.map((x) => (x.id === t.id ? { ...x, doneAt: done ? new Date().toISOString() : null, doneBy: done ? 'あなた' : null } : x)));
    start(async () => { const r = await call(() => toggleTaskAction(t.id, done)); if (!r.ok) { toast(r.error); setItems(p.items); router.refresh(); } });
  };

  const list = (staffId: number | null) => items.filter((t) => t.staffId === staffId && (!dotOnly || taskLabel(t.title).dot));
  const lines = (ts: TaskItem[]) => ts.length > 0 && (
    <ul className="tks">
      {ts.map((t) => (
        <TaskLine key={t.id} t={t} canCheck onToggle={(d) => toggle(t, d)} onProgress={(n) => run(() => taskProgressAction(t.id, n))}>
          <button type="button" className="btn ghost tk-edit" onClick={() => setEditing(editing === t.id ? null : t.id)} aria-expanded={editing === t.id}>
            {editing === t.id ? '閉じる' : '編集'}
          </button>
          {editing === t.id && (
            <EditForm t={t} staff={p.staff} busy={pending} toast={toast} onAttach={(fs) => attach(t.id, fs)} onUnattach={unattach}
              onSave={(v) => run(() => updateTaskAction(t.id, { ...v, storeId: p.storeId }), () => setEditing(null))}
              onDelete={() => { if (window.confirm(`「${t.title}」を消しますか？`)) run(() => deleteTaskAction(t.id), () => setEditing(null)); }} />
          )}
        </TaskLine>
      ))}
    </ul>
  );
  const add = (staffId: number | null, v: NewTask, done: () => void) =>
    run(async () => {
      const r = await addTaskAction({ storeId: p.storeId, date: p.date, staffId, kind: v.kind, title: v.title, note: v.note.trim() || null, atMin: toMin(v.at) });
      if (!r.ok || !v.files.length || !r.id) return r;
      const f = await addTaskFilesAction(r.id, formOf(v.files));
      return f.ok ? { ok: true as const, message: `追加しました（添付${v.files.length}件）` } : { ok: false as const, error: `予定は追加しましたが、添付できませんでした：${f.error}` };
    }, done);
  const attach = (taskId: number, files: File[]) => run(() => addTaskFilesAction(taskId, formOf(files)));
  const unattach = (id: number, name: string) => { if (window.confirm(`添付「${name}」を外しますか？`)) run(() => deleteTaskFileAction(id)); };

  const onShift = new Set(p.people.map((x) => x.id));
  const others = p.staff.filter((s) => !onShift.has(s.id));
  const open = p.leftovers;
  const dotCount=items.filter(t=>taskLabel(t.title).dot).length;

  return (
    <div className="tk-board">
      <div className="row" style={{marginBottom:12,flexWrap:"wrap"}}><button type="button" className={`btn${!dotOnly?" primary":""}`} aria-pressed={!dotOnly} onClick={()=>setDotOnly(false)}>すべて</button><button type="button" className={`btn${dotOnly?" primary":""}`} aria-pressed={dotOnly} onClick={()=>setDotOnly(true)}>DOTの指示（{dotCount}件）</button></div>
      {dotOnly&&dotCount===0&&<p className="sub">この日のDOT指示はありません。</p>}
      {!dotOnly && open.length > 0 && p.date >= p.today && (
        <section className="card tk-left">
          <div className="item-h"><b>終わっていない作業</b><span className="sub">（前の日まで・14日分）</span>
            <span className="end"><button className="btn" disabled={pending} onClick={() => run(() => moveTasksAction(open.map((t) => t.id), p.date))}>全部{md(p.date)}に回す</button></span>
          </div>
          <ul className="tks">
            {open.map((t) => (
              <TaskLine key={t.id} t={t} canCheck onToggle={(d) => toggle(t, d)} onProgress={(n) => run(() => taskProgressAction(t.id, n))}>
                <span className="tk-who">{md(t.date)}・{t.staffName ?? '全体'}</span>
                <button type="button" className="btn ghost tk-edit" disabled={pending} onClick={() => run(() => moveTasksAction([t.id], p.date))}>{md(p.date)}に回す</button>
              </TaskLine>
            ))}
          </ul>
        </section>
      )}

      <p className="sub tk-hint only-pc">📎 画像・PDFは、入力欄に<b>貼り付け</b>（右クリック→貼り付け／Ctrl+V）や<b>ドラッグ＆ドロップ</b>でも付けられます。</p>
      <section className="card tk-sec">
        <div className="tk-sh"><b>全体</b><span className="sub">その日に出勤する人みんなに見えます</span></div>
        {lines(list(null))}
        <AddRow placeholder="例：FedEx集荷 15時／来客 14時" onAdd={(v, done) => add(null, v, done)} busy={pending} />
      </section>

      <div className="tk-people">
        {p.people.filter(x=>!dotOnly||list(x.id).length>0).map((x) => (
          <section key={x.id} className="card tk-sec">
            <div className="tk-sh"><b>{x.name}</b><span className="sub num">{x.shift ?? 'シフトなし'}</span></div>
            {lines(list(x.id))}
            <AddRow placeholder="この人の作業を追加" onAdd={(v, done) => add(x.id, v, done)} busy={pending} />
          </section>
        ))}
      </div>

      <section className="card tk-sec">
        <div className="tk-sh"><b>ほかの人に作業を入れる</b><span className="sub">シフトが入っていない人にも入れられます</span></div>
        <OtherAdd staff={others} busy={pending} onAdd={(sid, v, done) => add(sid, v, done)} />
      </section>
      {node}
    </div>
  );
}

/** 追加の1行：内容を入れると種類・時刻が出る。Enterでも追加 */
type NewTask = { title: string; note: string; kind: 'task' | 'note'; at: string; files: File[] };
function AddRow({ placeholder, onAdd, busy, extra }: {
  placeholder: string; busy: boolean; extra?: React.ReactNode;
  onAdd: (v: NewTask, done: () => void) => void;
}) {
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [kind, setKind] = useState<'task' | 'note'>('task');
  const [at, setAt] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const submit = () => { if (title.trim()) onAdd({ title, note, kind, at, files }, () => { setTitle(''); setNote(''); setAt(''); setKind('task'); setFiles([]); setErr(null); ref.current?.focus(); }); };
  const [over, setOver] = useState(false);
  const pick = async (l: FileList | File[] | null) => {
    setReading(true);
    const r = await prepare(l, files.length);
    setReading(false);
    setErr(r.error);
    if (!r.error) setFiles((x) => [...x, ...r.files]);
    if (fileRef.current) fileRef.current.value = '';
  };
  return (
    <form className={`tk-add${over ? ' over' : ''}`} onSubmit={(e) => { e.preventDefault(); submit(); }}
      onDragOver={(e) => { if (dragsFiles(e)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { if (!dragsFiles(e)) return; e.preventDefault(); setOver(false); pick(filesOf(e.dataTransfer)); }}>
      {extra}
      <div className="tk-add-line">
        <input ref={ref} className="in tk-add-t" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={placeholder} aria-label="追加する内容" maxLength={200}
          title="画像はここに貼り付け（右クリック→貼り付け／Ctrl+V）やドロップでも付けられます"
          onPaste={(e) => { const f = filesOf(e.clipboardData); if (f.length) { e.preventDefault(); pick(f); } }} />
        <label className="btn ghost tk-clip" title="画像・PDFを選ぶ（ドロップ・貼り付けでも付けられます）">
          <span aria-hidden="true">📎</span><span className="sr">画像・PDFを付ける</span>
          <input ref={fileRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => pick(e.target.files)} />
        </label>
        <button className="btn primary only-pc" type="submit" disabled={busy || reading || !title.trim()}>追加</button>
      </div>
      {(files.length > 0 || reading || err) && (
        <div className="tk-pend">
          {files.map((f, i) => (
            <span key={i} className="nchip">{f.type === 'application/pdf' ? '📄' : '🖼'} {f.name}
              <button type="button" className="tk-file-x" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} aria-label={`${f.name}を外す`}>×</button></span>
          ))}
          {reading && <span className="sub">写真を縮めています…</span>}
          {err && <span className="bad-t sub">{err}</span>}
          {files.length > 0 && !title.trim() && <span className="sub">内容を入れて「追加」を押すと、一緒に付きます</span>}
        </div>
      )}
      {title.trim() && (
        <div className="tk-add-details">
        <label className="field"><span>詳しい内容（任意）</span><textarea className="in" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="手順や注意事項など" /></label>
        <div className="tk-add-more">
          <select className="sel" value={kind} onChange={(e) => setKind(e.target.value as 'task' | 'note')} aria-label="種類">
            <option value="task">作業（終わったらチェック）</option><option value="note">予定・連絡（チェックなし）</option>
          </select>
          <input className="in tk-add-at" type="time" value={at} onChange={(e) => setAt(e.target.value)} aria-label="時刻（なくてもよい）" step={300} />
        </div>
        </div>
      )}
      <button className="btn primary tk-mobile-submit only-sp" type="submit" disabled={busy || reading || !title.trim()}>追加する</button>
    </form>
  );
}

function OtherAdd({ staff, busy, onAdd }: { staff: Opt[]; busy: boolean; onAdd: (sid: number, v: NewTask, done: () => void) => void }) {
  const [sid, setSid] = useState(0);
  if (!staff.length) return <p className="sub" style={{ margin: 0 }}>全員この日のシフトに入っています。</p>;
  return (
    <AddRow placeholder="作業を追加" busy={busy || !sid}
      extra={<select className="sel tk-add-who" value={sid} onChange={(e) => setSid(Number(e.target.value))} aria-label="担当"><option value={0}>担当を選ぶ</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
      onAdd={(v, done) => { if (sid) onAdd(sid, v, done); }} />
  );
}

function EditForm({ t, staff, busy, onSave, onDelete, onAttach, onUnattach, toast }: {
  t: TaskItem; staff: Opt[]; busy: boolean; onDelete: () => void;
  onAttach: (files: File[]) => void; onUnattach: (id: number, name: string) => void; toast: (m: string) => void;
  onSave: (v: { date: string; staffId: number | null; kind: 'task' | 'note'; title: string; note: string | null; atMin: number | null }) => void;
}) {
  const [title, setTitle] = useState(t.title);
  const [note, setNote] = useState(t.note ?? '');
  const [at, setAt] = useState(toHm(t.atMin));
  const [kind, setKind] = useState(t.kind);
  const [sid, setSid] = useState(t.staffId ?? 0);
  const [date, setDate] = useState(t.date);
  const take = async (l: File[]) => {
    if (!l.length) return;
    const r = await prepare(l, t.files?.length ?? 0);
    if (r.error) toast(r.error); else if (r.files.length) onAttach(r.files);
  };
  // 内容・メモの欄に画像を貼り付けたら、文字ではなく添付にする
  const pasteFiles = (e: React.ClipboardEvent) => { const f = filesOf(e.clipboardData); if (f.length) { e.preventDefault(); take(f); } };
  return (
    <div className="tk-form"
      onDragOver={(e) => { if (dragsFiles(e)) e.preventDefault(); }}
      onDrop={(e) => { if (!dragsFiles(e)) return; e.preventDefault(); take(filesOf(e.dataTransfer)); }}>
      <label className="field"><span>内容</span><input className="in" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} onPaste={pasteFiles} /></label>
      <label className="field"><span>メモ（くわしく）</span><textarea className="in" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} onPaste={pasteFiles} /></label>
      <div className="field">
        <span>添付（画像・PDF。押すとすぐ付きます）</span>
        <TaskFiles files={t.files ?? []} busy={busy} onRemove={(id) => onUnattach(id, t.files?.find((f) => f.id === id)?.name ?? '')} />
        {(t.files?.length ?? 0) < MAX_FILES && (
          <div className="tk-attach-row">
            <label className="btn ghost tk-clip-l">
              📎 ファイルを選ぶ
              <input type="file" accept={ACCEPT} multiple hidden disabled={busy} onChange={async (e) => { const l = e.target.files; await take(l ? Array.from(l) : []); e.target.value = ''; }} />
            </label>
            <DropPaste onFiles={take} disabled={busy} />
          </div>
        )}
      </div>
      <div className="tk-form-row">
        <label className="field"><span>担当</span><select className="sel" value={sid} onChange={(e) => setSid(Number(e.target.value))}>
          <option value={0}>全体</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label className="field"><span>種類</span><select className="sel" value={kind} onChange={(e) => setKind(e.target.value as 'task' | 'note')}>
          <option value="task">作業</option><option value="note">予定・連絡</option></select></label>
        <label className="field"><span>時刻</span><input className="in" type="time" value={at} onChange={(e) => setAt(e.target.value)} step={300} /></label>
        <label className="field"><span>日付</span><input className="in" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <button type="button" className="btn ghost bad-t" onClick={onDelete} disabled={busy}>消す</button>
        <button type="button" className="btn primary" disabled={busy || !title.trim()}
          onClick={() => onSave({ date, staffId: sid || null, kind, title, note: note.trim() || null, atMin: toMin(at) })}>保存</button>
      </div>
    </div>
  );
}
