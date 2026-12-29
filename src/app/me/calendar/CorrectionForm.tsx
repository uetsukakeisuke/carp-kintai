'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { requestCorrectionAction } from '@/app/actions';
import { type Punch, type PunchKind } from '@/lib/calc';
import { actualBreakMax, allocateBreakDuration, requestedWork } from '@/lib/break-duration';
import { PUNCH_LABEL } from '@/components/PunchLog';
import { useToast } from '@/components/Toast';
import { call } from '@/lib/call';

// 時刻は1分単位で選ぶ（時と分を別々に）。24時以降は翌日（25時＝翌1時）
const HOURS: number[] = []; for (let h = 5; h <= 29; h++) HOURS.push(h);
const MINS: number[] = []; for (let m = 0; m < 60; m++) MINS.push(m);
const hm = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
const ALL: PunchKind[] = ['in', 'break_start', 'break_end', 'out'];
const r5 = (x: number) => Math.min(1799, Math.max(300, x));

/** 出勤・休憩開始・休憩終了・退勤を1回の申請でまとめて直す。直す打刻にチェックを入れて時刻を選ぶ */
export function CorrectionForm({ autoBreakOn, breakNow, date, current, suggested, planStart, planEnd, shiftOutside = false, allPunches }: {
  autoBreakOn: boolean; breakNow: number | null; // 休憩を自動で引く日か／いま入っている休憩（分。null は自動）
  date: string; current: { kind: PunchKind; minute: number | null }[]; suggested: PunchKind | PunchKind[]; planStart: number | null; planEnd: number | null; shiftOutside?:boolean; allPunches:Punch[];
}) {
  const KINDS: PunchKind[] = autoBreakOn ? ['in', 'out'] : ALL;
  const [brk, setBrk] = useState<{ on: boolean; v: number | null }>({ on: false, v: breakNow ?? 0 });
  const cur = (k: PunchKind) => current.find((c) => c.kind === k)?.minute ?? null;
  // 今の記録がなければ、シフトの時間から見当をつける（休憩はシフトの真ん中あたり）
  const guess = (k: PunchKind) => {
    const c = cur(k);
    if (c !== null) return r5(c);
    const s = planStart ?? 600, e = planEnd ?? s + 480, mid = s + Math.floor((e - s) / 2);
    return r5(k === 'in' ? s : k === 'out' ? e : k === 'break_start' ? mid - 30 : mid + 30);
  };
  const init = () => Object.fromEntries(ALL.map((k) => [k, { on: false, minute: guess(k), del: false }])) as Record<PunchKind, { on: boolean; minute: number; del: boolean }>;
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(init);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [pending, start] = useTransition();
  const [toast, node] = useToast();
  const router = useRouter();
  const set = (k: PunchKind, v: Partial<{ on: boolean; minute: number; del: boolean }>) => { setErr(''); setRows((x) => ({ ...x, [k]: { ...x[k], ...v } })); };
  const begin = () => { const r = init(); for (const k of [suggested].flat()) r[k].on = true; setRows(r); setBrk({ on: false, v: breakNow ?? 0 }); setErr(''); setOpen(true); };

  const picked = KINDS.filter((k) => rows[k].on);
  // 直したあとの時刻（チェックしていない打刻は今の記録）で順番を確かめる
  const after = KINDS.map((k) => ({ k, m: rows[k].on ? (rows[k].del ? null : rows[k].minute) : cur(k) })).filter((x): x is { k: PunchKind; m: number } => x.m !== null);
  // 順番がおかしくても申請はできる（店長が見て判断する）。気づけるように知らせるだけ
  let warn = '';
  for (let i = 1; i < after.length; i++) if (after[i].m < after[i - 1].m) { warn = `${PUNCH_LABEL[after[i].k]}が${PUNCH_LABEL[after[i - 1].k]}（${hm(after[i - 1].m)}）より前になっています。このままでも申請できます（店長が確認します）`; break; }
  // 休憩を直すときは、出勤と退勤がそろってから（記録はそのまん中に置く。計算に使うのは長さだけ）
  const at = (k: PunchKind) => after.find((x) => x.k === k)?.m ?? null;
  const inM = at('in'), outM = at('out');
  const work = requestedWork(allPunches,picked.map(k=>({kind:k,minute:rows[k].del?-1:rows[k].minute})));
  const maxBreak = actualBreakMax(work);
  const brkAt = autoBreakOn && brk.on && brk.v !== null ? allocateBreakDuration(work,brk.v) : null;
  const brkItems: { kind: PunchKind; minute: number }[] = !autoBreakOn || !brk.on ? []
    : brk.v === null ? (breakNow === null ? [] : [{ kind: 'break_start', minute: -1 }, { kind: 'break_end', minute: -1 }])
    : brkAt ?? [];
  const bad = !autoBreakOn || !brk.on || brk.v === null || brkAt ? ''
    : maxBreak === null ? '休憩を直すには、出勤と退勤の時刻も必要です（勤務中のときは、退勤してから申請してください）' : '実際の出退勤区間に収まる整数の休憩分数を入力してください';
  const count = picked.length + (brkItems.length ? 1 : 0);
  // 休憩の開始と終了が片方だけになるとき（止めはしない。今まさに休憩中のこともあるため）
  const hasK = (k: PunchKind) => after.some((x) => x.k === k);
  const half = (rows.break_start.on || rows.break_end.on) && hasK('break_start') !== hasK('break_end')
    ? `${hasK('break_start') ? '休憩終了' : '休憩開始'}の記録がありません。休憩を取っていないなら、もう片方も「取り消す」にしてください` : '';
  const same = picked.filter((k) => !rows[k].del && cur(k) === rows[k].minute);

  if (!open) return <div>{shiftOutside && planEnd!==null && <div className="card" style={{marginBottom:8}}><b>シフト外の打刻を確認</b><p className="sub">シフト終了時刻で実際に勤務を終えていた場合のみ、その時刻を申請してください。実際に超過勤務した場合は実績のまま記録します。</p><button type="button" className="btn" onClick={()=>{const r=init();r.out={on:true,minute:planEnd,del:false};setRows(r);setReason('シフト終了時刻で実際に勤務を終え、退勤打刻を忘れました');setErr('');setOpen(true);}}>シフト終了時刻で退勤していた（修正申請）</button> <button type="button" className="btn" onClick={()=>{ const r=init();r.out.on=true;setRows(r);setReason('実際にシフト外の勤務をしました。退勤時刻を確認します。');setOpen(true);}}>実際に超過勤務した（時刻確認）</button></div>}<button className="btn" style={{ width: '100%' }} onClick={begin}>打刻の修正を申請（{autoBreakOn ? '出勤・退勤・休憩' : '出勤・休憩・退勤'}をまとめて）</button>{node}</div>;
  return (
    <div className="card cr-card">
      <div className="cr-head">
        <p className="sub" style={{ margin: 0 }}>直す打刻にチェックを入れて、正しい時刻を1分単位で選んでください。まとめて1回で申請できます。押し間違えた打刻は「取り消す」にできます。{autoBreakOn && '休憩は自動で引いています（6時間を超えたら45分、8時間を超えたら60分）。休憩を取らなかった日・長さが違う日だけ直してください。'}</p>
        <button type="button" className="btn ghost" onClick={() => { const all = picked.length < KINDS.length; setErr(''); setRows((x) => ({ ...x, ...Object.fromEntries(KINDS.map((k) => [k, { ...x[k], on: all }])) }) as typeof x); }}>
          {picked.length < KINDS.length ? (autoBreakOn ? '出勤と退勤を直す' : '4つすべて直す') : 'チェックを外す'}
        </button>
      </div>
      <div className="cr-rows" role="group" aria-label="直す打刻">
        {KINDS.map((k) => {
          const c = cur(k), on = rows[k].on;
          return (
            <div key={k} className={`cr-row${on ? ' on' : ''}`}>
              <label className="cr-k" htmlFor={`cc-${k}`}>
                <input id={`cc-${k}`} type="checkbox" checked={on} onChange={(e) => set(k, { on: e.target.checked })} />
                <b>{PUNCH_LABEL[k]}</b>
              </label>
              <span className="sub cr-now">今の記録 <span className="num">{c === null ? 'なし' : hm(c)}</span></span>
              <span className={`cr-time${rows[k].del ? ' del' : ''}`}>
                <select className="sel" aria-label={`${PUNCH_LABEL[k]}の時`} value={Math.floor(rows[k].minute / 60)} disabled={!on || rows[k].del}
                  onChange={(e) => set(k, { minute: Number(e.target.value) * 60 + (rows[k].minute % 60) })}>
                  {HOURS.map((h) => <option key={h} value={h}>{h}時</option>)}
                </select>
                <select className="sel" aria-label={`${PUNCH_LABEL[k]}の分`} value={rows[k].minute % 60} disabled={!on || rows[k].del}
                  onChange={(e) => set(k, { minute: Math.floor(rows[k].minute / 60) * 60 + Number(e.target.value) })}>
                  {MINS.map((m) => <option key={m} value={m}>{String(m).padStart(2, '0')}分</option>)}
                </select>
              </span>
              {on && c !== null && (
                <label className="cr-del"><input type="checkbox" checked={rows[k].del} onChange={(e) => set(k, { del: e.target.checked })} /> この打刻を取り消す（押し間違い）</label>
              )}
            </div>
          );
        })}
        {autoBreakOn && (
          <div className={`cr-row${brk.on ? ' on' : ''}`}>
            <label className="cr-k" htmlFor="cc-brk"><input id="cc-brk" type="checkbox" checked={brk.on} onChange={(e) => { setErr(''); setBrk((x) => ({ ...x, on: e.target.checked })); }} /><b>休憩</b></label>
            <span className="sub cr-now">今 <span className="num">{breakNow === null ? '自動' : breakNow ? `${breakNow}分` : 'なし'}</span></span>
            <span className="cr-time">
              <input className="in num" aria-label="実際の休憩（分）" type="number" inputMode="numeric" min={0} max={maxBreak??undefined} step={1} disabled={!brk.on} value={brk.v===null?'':Number.isNaN(brk.v)?'':brk.v} placeholder={brk.v===null?'自動':'分'} onChange={e=>{setErr('');setBrk({on:true,v:e.target.value===''?NaN:Number(e.target.value)})}}/> 分
              {breakNow!==null&&<button type="button" className="btn sm" disabled={!brk.on} onClick={()=>setBrk({on:true,v:null})}>自動に戻す</button>}
              <span className="sub">1分単位・{maxBreak===null?'出退勤の確定が必要':`最大 ${maxBreak}分`}。退勤から再出勤までの中抜けは含めないでください。</span>
            </span>
          </div>
        )}
      </div>
      <div className="formgrid">
        <label htmlFor="cr">理由</label>
        <input id="cr" className="in" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="出勤と退勤を押し忘れました" maxLength={200} />
      </div>
      {bad && <p className="err">{bad}</p>}
      {warn && <p className="sub" style={{ margin: 0, color: '#b45309' }}>{warn}</p>}
      {half && <p className="sub" style={{ margin: 0 }}>{half}</p>}
      {!bad && same.length > 0 && <p className="sub" style={{ margin: 0 }}>{same.map((k) => PUNCH_LABEL[k]).join('・')}は今の記録と同じ時刻です。</p>}
      {err && <p className="err">{err}</p>}
      <div className="actions">
        <button className="btn" style={{ flex: 1 }} onClick={() => setOpen(false)}>やめる</button>
        <button className="btn primary" style={{ flex: 2 }} disabled={pending || !count || !!bad} onClick={() => {
          if (!reason.trim()) { setErr('理由を入力してください'); return; }
          start(async () => {
            const r = await call(() => requestCorrectionAction(date, [...picked.map((k) => ({ kind: k, minute: rows[k].del ? -1 : rows[k].minute })), ...brkItems], reason));
            if (!r.ok) { setErr(r.error); return; }
            setOpen(false); setReason(''); toast(r.message ?? '申請しました');
          });
        }}>{count > 1 ? `${count}件まとめて申請する` : '申請する'}</button>
      </div>
      {node}
    </div>
  );
}
