'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { editPunchesAction } from '@/app/actions';
import { summarizeDay, NEXT, autoBreakDay, shownPunches, enteredBreak, placeBreak, type PunchKind } from '@/lib/calc';
import { isProvisionalOut } from '@/lib/work-rules';
import { reqLabels } from '@/components/PunchLog';
import { useToast } from '@/components/Toast';
import { call } from '@/lib/call';

const LABEL: Record<PunchKind, string> = { in: '出勤', break_start: '休憩開始', break_end: '休憩終了', out: '退勤' };
const ALL: PunchKind[] = ['in', 'break_start', 'break_end', 'out'];
const BREAKS = Array.from({ length: 37 }, (_, i) => i * 5); // 0〜180分
const HOURS = Array.from({ length: 30 }, (_, i) => i); // 0〜29時（24時以降は翌日）
const MINS = Array.from({ length: 60 }, (_, i) => i);
const hm = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
type Row = { key: number; id?: number; kind: PunchKind; minute: number };
type Req = { id: number; kind: PunchKind; minute: number; reason: string };

function Editor({ staffId, name, date, dateText, punches, plan, requests = [], onClose, onSaved }: {
  staffId: number; name: string; date: string; dateText: string; punches: { id: number; kind: PunchKind; minute: number; via?: string; original_minute?: number | null }[]; plan: { start: number; end: number } | null; requests?: Req[]; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // 休憩を自動で引く日は、出勤・退勤だけを並べ、休憩は分数で選ぶ（null は自動）
  const autoB = autoBreakDay(date);
  const KINDS = autoB ? (['in', 'out'] as PunchKind[]) : ALL;
  const was = autoB ? enteredBreak(punches) : null;
  const [brk, setBrk] = useState<number | null>(was);
  const [brkAt, setBrkAt] = useState<[number, number] | null>(null); // 申請の時刻をそのまま使うとき（申請が「承認」になるように）
  const [rows, setRows] = useState<Row[]>(() => shownPunches(punches, date).map((p, i) => ({ key: i, id: p.id, kind: p.kind, minute: p.minute })));
  const [reason, setReason] = useState('');
  const provisional = punches.some(isProvisionalOut);
  const [confirmed, setConfirmed] = useState(false);
  const [err, setErr] = useState('');
  let seq = 100;
  const sorted = [...rows].sort((a, b) => a.minute - b.minute);
  // 順番のチェック（出勤 →（休憩開始 → 休憩終了）→ 退勤）
  let bad = '';
  { let last: PunchKind | 'none' = 'none'; for (const r of sorted) { if (!NEXT[last].includes(r.kind)) { bad = `${LABEL[r.kind]} ${hm(r.minute)} の順番が正しくありません`; break; } last = r.kind; } }
  // 保存する打刻：休憩を入れたときは、最初の勤務のまん中に休憩の組を足す
  const firstIn = sorted.find((r) => r.kind === 'in'), firstOut = sorted.find((r) => r.kind === 'out');
  let all: { id?: number; kind: PunchKind; minute: number }[] = sorted;
  if (autoB && brk !== null && !bad) {
    const fits = brkAt && firstIn && firstOut && brkAt[0] > firstIn.minute && brkAt[1] < firstOut.minute ? brkAt : null;
    const pos = fits ?? (firstIn && firstOut ? placeBreak(firstIn.minute, firstOut.minute, brk) : null);
    if (!pos) bad = firstIn && firstOut ? '休憩が勤務の長さを超えています' : '休憩を入れるには、出勤と退勤の両方が必要です';
    else {
      const i = sorted.indexOf(firstIn!);
      all = [...sorted.slice(0, i + 1), { kind: 'break_start', minute: pos[0] }, { kind: 'break_end', minute: pos[1] }, ...sorted.slice(i + 1)];
    }
  }
  const sum = summarizeDay(all, { isPast: true, date });
  const bs = requests.find((q) => q.kind === 'break_start'), be = requests.find((q) => q.kind === 'break_end');
  const useBreak = () => { if (!bs || !be) return; if (bs.minute === -1) { setBrk(null); setBrkAt(null); } else { setBrk(be.minute - bs.minute); setBrkAt([bs.minute, be.minute]); } };
  const reqs = autoB ? requests.filter((q) => q.kind === 'in' || q.kind === 'out') : requests;
  const upd = (key: number, v: Partial<Row>) => setRows((x) => x.map((r) => (r.key === key ? { ...r, ...v } : r)));
  const add = () => {
    const last = sorted[sorted.length - 1];
    const kind: PunchKind = last ? (NEXT[last.kind].at(-1) ?? 'in') : 'in';
    const minute = last ? Math.min(last.minute + 60, 29 * 60 + 59) : plan?.start ?? 600;
    setRows((x) => [...x, { key: Date.now() + seq++, kind, minute }]);
  };
  // 本人からの修正申請の時刻を入れる（同じ種類の打刻があればいちばん早いものを直し、なければ足す）
  const useRequest = (q: Req) => setRows((x) => {
    if (q.minute === -1) return x.filter((r) => r.kind !== q.kind); // 取り消しの申請：その種類の打刻を外す
    const same = [...x].filter((r) => r.kind === q.kind).sort((a, b) => a.minute - b.minute)[0];
    return same ? x.map((r) => (r.key === same.key ? { ...r, minute: q.minute } : r)) : [...x, { key: Date.now() + seq++, kind: q.kind, minute: q.minute }];
  });
  const fillPlan = () => plan && setRows((x) => [...x.filter((r) => r.id).map((r) => r), ...(x.some((r) => r.kind === 'in') ? [] : [{ key: Date.now(), kind: 'in' as PunchKind, minute: plan.start }]), ...(x.some((r) => r.kind === 'out') ? [] : [{ key: Date.now() + 1, kind: 'out' as PunchKind, minute: plan.end }])]);
  const save = () => {
    setErr('');
    if (provisional && autoB && brk === null) { setErr('実際に取った休憩分数を入力してください（休憩なしも選択できます）'); return; }
    if (provisional && (!confirmed || !reason.trim())) { setErr('本人に実際の退勤・休憩時間を確認し、理由を記入してください'); return; }
    start(async () => {
      const r = await call(() => editPunchesAction(staffId, date, all.map((x) => ({ id: x.id ?? null, kind: x.kind, minute: x.minute })), reason, provisional && confirmed));
      if (!r.ok) { setErr(r.error); return; }
      onSaved(r.message ?? '直しました'); onClose();
    });
  };
  return (
    <div className="scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="peT">
        <h3 id="peT">{name}　{dateText}の勤怠を直す</h3>
        <div className="meta">{plan ? `予定 ${hm(plan.start)}〜${hm(plan.end)}` : '予定なし'}・24時以降は翌日（例 25:30＝翌1:30）</div>
        {requests.length > 0 && (
          <div className="pe-req">
            <b>本人からの修正申請</b>
            {reqs.map((q) => (
              <div key={q.id} className="pe-req-row">
                <span><b>{LABEL[q.kind]}</b> {q.minute === -1 ? <>を<b className="bad-t">取り消す</b></> : <>を <span className="num">{hm(q.minute)}</span> に</>}<span className="sub">　{q.reason}</span></span>
                <button type="button" className="btn sm" onClick={() => useRequest(q)}>{q.minute === -1 ? 'この打刻を外す' : 'この時刻を入れる'}</button>
              </div>
            ))}
            {autoB && bs && be && (
              <div className="pe-req-row">
                <span><b>休憩</b> を <span className="num">{reqLabels([bs, be], date)[0][1]}</span> に<span className="sub">　{bs.reason}</span></span>
                <button type="button" className="btn sm" onClick={useBreak}>この休憩を入れる</button>
              </div>
            )}
            {requests.length > 1 && <button type="button" className="btn sm" style={{ justifySelf: 'start' }} onClick={() => { reqs.forEach((q) => useRequest(q)); if (autoB) useBreak(); }}>申請の時刻をすべて入れる</button>}
            <p className="sub" style={{ margin: 0 }}>申請と同じ時刻で保存すると、申請は「承認」になります。</p>
          </div>
        )}
        <div className="pe-rows">
          {sorted.map((r) => (
            <div key={r.key} className="pe-row">
              <select className="sel" value={r.kind} onChange={(e) => upd(r.key, { kind: e.target.value as PunchKind })} aria-label="種類">
                {KINDS.map((k) => <option key={k} value={k}>{LABEL[k]}</option>)}
              </select>
              <select className="sel num" value={Math.floor(r.minute / 60)} onChange={(e) => upd(r.key, { minute: Number(e.target.value) * 60 + (r.minute % 60) })} aria-label="時">
                {HOURS.map((h) => <option key={h} value={h}>{h}時{h >= 24 ? '(翌)' : ''}</option>)}
              </select>
              <select className="sel num" value={r.minute % 60} onChange={(e) => upd(r.key, { minute: Math.floor(r.minute / 60) * 60 + Number(e.target.value) })} aria-label="分">
                {MINS.map((m) => <option key={m} value={m}>{String(m).padStart(2, '0')}分</option>)}
              </select>
              <button type="button" className="btn ghost pe-del" onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))} aria-label={`${LABEL[r.kind]}を消す`}>×</button>
            </div>
          ))}
          {!sorted.length && <p className="sub" style={{ margin: 0 }}>打刻がありません。「＋ 打刻を足す」で入れてください。</p>}
        </div>
        {autoB && sorted.length > 0 && (
          <label className="row" style={{ gap: 8, marginTop: 8 }}><b>休憩</b>
            <select className="sel" aria-label="休憩" value={brk === null ? 'auto' : String(brk)} onChange={(e) => { setBrkAt(null); setBrk(e.target.value === 'auto' ? null : Number(e.target.value)); }}>
              <option value="auto">自動（6時間超で45分・8時間超で60分）</option>
              {[...new Set([...BREAKS, ...(brk === null ? [] : [brk])])].sort((a, b) => a - b).map((b) => <option key={b} value={b}>{b ? `${b}分` : '休憩なし'}</option>)}
            </select>
          </label>
        )}
        <div className="row" style={{ gap: 8, margin: '8px 0' }}>
          <button type="button" className="btn" onClick={add}>＋ 打刻を足す</button>
          {plan && !rows.some((r) => r.kind === 'in' || r.kind === 'out') && <button type="button" className="btn" onClick={fillPlan}>予定どおり入れる</button>}
          {plan && rows.some((r) => r.kind === 'in') && !rows.some((r) => r.kind === 'out') && <button type="button" className="btn" onClick={() => setRows((x) => [...x, { key: Date.now(), kind: 'out', minute: plan.end }])}>退勤を予定の{hm(plan.end)}で入れる</button>}
        </div>
        {bad ? <p className="err">{bad}。{!autoB ? '出勤 →（休憩開始 → 休憩終了）→ 退勤 の順にしてください。' : !bad.startsWith('休憩') && '出勤 → 退勤 の順にしてください。'}</p>
          : sorted.length > 0 && <div className="delta">実働 <b className="num">{(sum.workMin / 60).toFixed(2).replace(/\.?0+$/, '')}時間</b>（休憩 {sum.breakMin}分{sum.breakAuto ? '・自動' : ''}）{sum.state === 'missing' && '・退勤がまだありません'}</div>}
        {provisional && <label className="banner warn"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />本人に実際の退勤時刻と休憩を確認済み（8時間超も含め実際の勤務を登録）</label>}
        <label className="sub" htmlFor="peR" style={{ display: 'block', marginTop: 10 }}>理由（{provisional ? '必須' : '任意'}）</label>
        <input id="peR" className="in" style={{ width: '100%' }} value={reason} maxLength={200} placeholder="例：退勤の押し忘れ" onChange={(e) => setReason(e.target.value)} />
        {err && <p className="err" role="alert">{err}</p>}
        <p className="sub" style={{ margin: '8px 0 0' }}>直した打刻は「修正済み」と表示され、修正前の時刻と理由が記録に残ります。</p>
        <div className="actions">
          <button className="btn" onClick={onClose}>キャンセル</button>
          <button className="btn primary" disabled={pending || !!bad} onClick={save}>{pending ? '保存中…' : '保存する'}</button>
        </div>
      </div>
    </div>
  );
}

/** 勤怠実績の各行の「直す」ボタン */
export function EditPunchesButton(p: { staffId: number; name: string; date: string; dateText: string; punches: { id: number; kind: PunchKind; minute: number; via?: string; original_minute?: number | null }[]; plan: { start: number; end: number } | null; requests?: Req[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const [toast, node] = useToast();
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>{p.label ?? '直す'}</button>
      {open && <Editor {...p} onClose={() => setOpen(false)} onSaved={toast} />}
      {node}
    </>
  );
}

/** 予定にない人の勤務を入れる */
export function AddAttendance({ staff, date, dateText }: { staff: { id: number; name: string }[]; date: string; dateText: string }) {
  const [sel, setSel] = useState(0);
  const st = staff.find((s) => s.id === sel);
  return (
    <div className="row" style={{ gap: 8 }}>
      <select className="sel" value={sel} onChange={(e) => setSel(Number(e.target.value))} aria-label="勤務を入れるスタッフ">
        <option value={0}>スタッフを選ぶ</option>
        {staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {st ? <EditPunchesButton staffId={st.id} name={st.name} date={date} dateText={dateText} punches={[]} plan={null} label="勤務を入れる" /> : <button className="btn" disabled>勤務を入れる</button>}
    </div>
  );
}
