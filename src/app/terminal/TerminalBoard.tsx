'use client';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { terminalStateAction, terminalPunchAction, disableTerminalAction, checkPunchCodeAction } from '@/app/actions';
import { allowedActualPunches } from '@/lib/work-rules';
import { lastKind, shownPunches, autoBreakDay, type PunchKind } from '@/lib/calc';
import { Keypad } from '@/components/Keypad';
import { Clock } from '@/components/Clock';
import { PunchButtons } from '@/components/PunchButtons';
import { PunchLog, STATE_LABEL, PUNCH_LABEL } from '@/components/PunchLog';
import { useToast } from '@/components/Toast';
import { terminalPriorPunchesAction } from '@/app/prior-punch-actions';
import { PriorPunchReview } from '@/components/PriorPunchReview';
import type {PriorIssue} from '@/lib/prior-punch';
import { call } from '@/lib/call';
import type { FacePunchResult } from '@/lib/punch-photo';
import { FaceStep } from '@/components/FaceStep';
import { loadFace } from '@/lib/face-client';
import { getLocalFace, settleLocalFace } from '@/lib/face-local';
import { FacePass } from './FacePass';

const hm = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
type Row = { id: number; name: string; date: string; state: string; plan: { start: number; end: number } | null; punches: { kind: PunchKind; minute: number }[] };

export function TerminalBoard({ storeName, rows, managers, photosEnabled = false }: { photosEnabled?:boolean; storeName: string; rows: Row[]; managers: { id: number; name: string }[] }) {
  const router = useRouter();
  const selectedId=useRef<number|null>(null);
  const [sel, setSel] = useState<Row | null>(null);
  const [activity,setActivity]=useState(0);
  const [pin, setPin] = useState('');
  const [punches, setPunches] = useState<{ kind: PunchKind; minute: number }[] | null>(null);
  const [day, setDay] = useState(''); // その打刻の勤務日（休憩を打刻する日かどうか）
  const [faceKind, setFaceKind] = useState<PunchKind | null>(null);
  const [priorReview,setPriorReview]=useState<{kind:PunchKind;face:FacePunchResult;issues:PriorIssue[];count:number;pending:number;unavailable:boolean}|null>(null);
  const [faceDone, setFaceDone] = useState<FacePunchResult | null>(null); // 顔は済み。打刻コードを入れると進む
  const [codeKind, setCodeKind] = useState<PunchKind | null>(null); // 打刻コードを入れている打刻
  // 店舗端末では顔認証の準備を最初にしておく
  useEffect(() => { const t = setTimeout(() => loadFace().catch(() => {}), 2000); return () => clearTimeout(t); }, []);
  const [err, setErr] = useState('');
  const [pending, start] = useTransition();
  const [toast, node] = useToast();
  const [admin, setAdmin] = useState(false);
  // 顔パス（カメラの前に立つだけ）と、名前を選んで打刻を切り替える。端末ごとに覚えておく
  const [mode, setMode] = useState<'face' | 'name' | null>(null);
  useEffect(() => { let m: string | null = null; try { m = localStorage.getItem('kintai-terminal-mode'); } catch {} setMode(m === 'name' ? 'name' : 'face'); }, []);
  const faceRows = useMemo(() => rows.map((r) => ({ id: r.id, name: r.name, date: r.date, punches: r.punches })), [rows]);
  const changeMode = (m: 'face' | 'name') => { if(admin||sel)return;setMode(m); try { localStorage.setItem('kintai-terminal-mode', m); } catch {} };
  const [mgr, setMgr] = useState<number>(managers[0]?.id ?? 0);

  // 最新の状態にし続ける（1分ごと）。入力中は止める。
  useEffect(() => { if (sel || admin) return; const t = setInterval(() => router.refresh(), 60000); return () => clearInterval(t); }, [sel, admin, router]);
  // 最後の操作から45秒放置されたら閉じる（本人が操作中のときは閉じない）。
  useEffect(() => { if (!sel) return; const t = setTimeout(() => close(), 45000); return () => clearTimeout(t); }, [sel, punches, activity]); // eslint-disable-line

  const close = () => { selectedId.current=null;setSel(null); setPin(''); setPunches(null); setErr(''); setFaceKind(null); setCodeKind(null); setPriorReview(null); setFaceDone(null); };
  // 名前を押したら、その人の今日の状態を読み込む
  const open = (r: Row) => {
    selectedId.current=r.id;setSel(r); setErr('');
    start(async () => {
      const x = await call(() => terminalStateAction(r.id));
      if(selectedId.current!==r.id)return;
      if (!x.ok) { setErr(x.error); return; }
      setDay(x.date); setPunches(x.punches);
    });
  };
  // 退勤と、この端末に顔を登録済みの人は、そのまま顔の確認へ。それ以外は打刻コードを入れてから
  const punch = (k: PunchKind) => { setErr(''); setPin(''); setFaceDone(null); if (k === 'out' || (sel && getLocalFace(sel.id))) setFaceKind(k); else setCodeKind(k); };
  const check = (v: string) => start(async () => {
    setErr('');
    const r = await call(() => checkPunchCodeAction(v));
    if (!r.ok) { setErr(r.error); setPin(''); return; }
    if (faceDone && codeKind) { reviewBeforePunch(codeKind, faceDone, v); return; }
    setFaceKind(codeKind); setCodeKind(null);
  });
  const doPunch = (k: PunchKind, f: FacePunchResult, code = pin) => start(async () => {
    setPriorReview(null);
    const r = await call(() => terminalPunchAction(sel!.id, code, k, f));
    if (r.ok && f.r === 'reregistered') settleLocalFace(sel!.id);
    const name = sel!.name;
    close();
    toast(r.ok ? `${name}さん ${r.message}` : r.error);
    router.refresh();
  });

  const reviewBeforePunch=(k:PunchKind,f:FacePunchResult,code=pin)=>start(async()=>{
    const id=sel?.id;if(!id)return;
    // 顔が合わない・顔なしのときは、打刻コードを入れてから記録する
    if(k!=='out'&&!code&&f.r!=='ok'){setFaceDone(f);setFaceKind(null);setCodeKind(k);return;}
    const r=await call(()=>terminalPriorPunchesAction(id),4000);
    if(selectedId.current!==id)return;
    if(!r.ok||r.count){
      setPriorReview({kind:k,face:f,issues:r.ok?r.issues:[],count:r.ok?r.count:0,pending:r.ok?r.pending:0,unavailable:!r.ok});return;
    }
    doPunch(k,f,code);
  });
  return (
    <main className="wrap" style={{ paddingTop: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>{storeName} 打刻</h1>
        <button className="btn ghost" onClick={() => setAdmin(true)}>端末の設定</button>
      </div>
      <div className="seg" role="group" aria-label="打刻のしかた" style={{ margin: '8px auto 0', display: 'flex', width: 'max-content' }}>
        <a href="#" onClick={(e) => { e.preventDefault(); changeMode('face'); }} aria-current={mode === 'face' ? 'page' : undefined}>顔パス</a>
        <a href="#" onClick={(e) => { e.preventDefault(); changeMode('name'); }} aria-current={mode === 'name' ? 'page' : undefined}>名前を選ぶ</a>
      </div>
      <Clock />
      {mode === 'face' && !admin && <FacePass photosEnabled={photosEnabled} rows={faceRows} onPunched={() => router.refresh()} onNameMode={() => changeMode('name')} />}
      {mode === 'name' && <>
      <p className="sub" style={{ textAlign: 'center', marginTop: 0 }}>自分の名前を押して打刻してください（退勤以外は打刻コード4桁が必要です）。</p>
      <div className="termgrid">
        {rows.map((r) => (
          <button key={r.id} className="tcard" onClick={() => open(r)}>
            <b>{r.name}</b>
            <span className={`stt s-${r.state}`}>{STATE_LABEL[r.state]}</span>
            <small className="sub num">{r.plan ? `${hm(r.plan.start)}〜${hm(r.plan.end)}` : 'シフトなし'}</small>
          </button>
        ))}
      </div>
      </>}
      {sel && (
        <div className="scrim" onClick={(e) => e.target === e.currentTarget && close()}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="tm" onClickCapture={()=>setActivity(Date.now())} onKeyDownCapture={()=>setActivity(Date.now())}>
            <h3 id="tm">{sel.name}さん</h3>
            {priorReview ? <PriorPunchReview issues={priorReview.issues} count={priorReview.count} pending={priorReview.pending} unavailable={priorReview.unavailable} onClose={close} onContinue={()=>doPunch(priorReview.kind,priorReview.face)}/> : punches === null ? (
              <p className="sub" style={{ textAlign: 'center' }}>読み込んでいます…</p>
            ) : codeKind ? (
              <>
                <p className="meta">{PUNCH_LABEL[codeKind]}：打刻コード（4桁）を入れてください</p>
                <Keypad value={pin} onChange={setPin} onDone={check} disabled={pending} />
              </>
            ) : faceKind ? (
              <>
                {pending ? <p className="sub" style={{ textAlign: 'center' }}>記録しています…</p>
                  : <FaceStep photosEnabled={photosEnabled} staffId={sel.id} onResult={(f) => reviewBeforePunch(faceKind, f)} />}
              </>
            ) : (
              <>
                <p className="meta">{sel.plan ? `今日のシフト ${hm(sel.plan.start)}〜${hm(sel.plan.end)}` : '今日のシフトはありません'}</p>
                <PunchButtons breaks={!autoBreakDay(day)} allowed={allowedActualPunches(punches, day)} reClockIn={lastKind(shownPunches(punches, day)) === 'out'} disabled={pending} onPunch={punch} />
                {punches.length > 0 && <div className="todaylog" style={{ marginTop: 12 }}><PunchLog punches={shownPunches(punches, day)} /></div>}
              </>
            )}
            {err && <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>}
            <div className="actions"><button className="btn" onClick={close}>閉じる</button></div>
          </div>
        </div>
      )}
      {admin && (
        <div className="scrim" onClick={(e) => e.target === e.currentTarget && setAdmin(false)}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="ta">
            <h3 id="ta">店舗端末の設定を解除</h3>
            <p className="meta">解除すると、この端末は通常のログイン画面に戻ります。店長・管理者のパスワードが必要です。</p>
            <select className="sel" value={mgr} onChange={(e) => setMgr(Number(e.target.value))} style={{ width: '100%', marginBottom: 8 }}>
              {managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <Keypad value={pin} onChange={setPin} disabled={pending} onDone={(v) => start(async () => { const r = await call(() => disableTerminalAction(mgr, v)); if (r && !r.ok) { setErr(r.error); setPin(''); } })} />
            {err && <p className="err">{err}</p>}
            <div className="actions"><button className="btn" onClick={() => { setAdmin(false); setPin(''); setErr(''); }}>やめる</button></div>
          </div>
        </div>
      )}
      {node}
    </main>
  );
}
