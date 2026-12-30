'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { punchAction, checkPunchCodeAction } from '@/app/actions';
import type { FacePunchResult } from '@/lib/punch-photo';
import { FaceStep } from '@/components/FaceStep';
import { loadFace } from '@/lib/face-client';
import { getLocalFace, settleLocalFace } from '@/lib/face-local';
import type { PunchKind } from '@/lib/calc';
import { useToast } from '@/components/Toast';
import { PunchButtons } from '@/components/PunchButtons';
import { PUNCH_LABEL } from '@/components/PunchLog';
import { Clock } from '@/components/Clock';
import { Keypad } from '@/components/Keypad';
import { myPriorPunchesAction } from '@/app/prior-punch-actions';
import { PriorPunchReview } from '@/components/PriorPunchReview';
import { PRIOR_LABEL,issueHref,type PriorIssue } from '@/lib/prior-punch';
import Link from '@/components/IntentLink';
import { call } from '@/lib/call';

export function PunchPanel({ allowed, reClockIn, breaks, staffId, face = true, photosEnabled = false }: { allowed: PunchKind[]; reClockIn: boolean; breaks: boolean; serverNow: number; staffId: number; face?: boolean; photosEnabled?:boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [toast, toastNode] = useToast();
  const [kind, setKind] = useState<PunchKind | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [prior,setPrior]=useState<PriorIssue[]>([]);
  const [checkingPrior,setCheckingPrior]=useState(false);
  const [review,setReview]=useState<{kind:PunchKind;issues:PriorIssue[];unavailable:boolean}|null>(null);
  useEffect(()=>{
    let alive=true;
    const update=async()=>{const r=await call(()=>myPriorPunchesAction());if(alive&&r.ok)setPrior(r.issues);};
    void update();const vis=()=>{if(document.visibilityState==='visible')void update();};
    document.addEventListener('visibilitychange',vis);
    return()=>{alive=false;document.removeEventListener('visibilitychange',vis);};
  },[]);
  const [faceDone, setFaceDone] = useState<FacePunchResult | null>(null); // 顔は済み。打刻コードを入れると記録する
  // 顔が合った出勤は、入口の端末と同じく3秒待ってから記録する（押し間違い・別の人のときに止められる）
  const [count, setCount] = useState<{ f: FacePunchResult; n: number } | null>(null);
  const countRef = useRef(count); countRef.current = count;
  const [faceStep, setFaceStep] = useState<string | null>(null); // 打刻コードが正しかったら顔の撮影へ
  // 顔認証の準備を先にしておく（初回は数秒かかるため）
  useEffect(() => { if (face) { const t = setTimeout(() => loadFace().catch(() => {}), 1500); return () => clearTimeout(t); } }, [face]);

  // 画面を開いたままにしても状態がずれないよう、復帰時に最新化する
  useEffect(() => {
    const f = () => document.visibilityState === 'visible' && router.refresh();
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [router]);

  const close = () => { setKind(null); setCode(''); setErr(''); setFaceStep(null); setFaceDone(null); setCount(null); };
  // 打刻コード（全員 1111）を入れると記録する
  const record = (v: string, f?: FacePunchResult, explicitKind?:PunchKind) => start(async () => {
    const k = explicitKind ?? kind!;
    // 顔が合えば打刻コードは不要。合わない・顔なし・登録し直しは、打刻コードを入れてから記録する
    if (k !== 'out' && !v && f?.r !== 'ok') { setFaceDone(f ?? null); setFaceStep(null); setCode(''); setErr(''); return; }
    const r = await call(() => punchAction(k, v, f));
    if (!r.ok) { setErr(r.error); setCode(''); setFaceStep(null); if (f) setFaceDone(f); return; }
    if (f?.r === 'reregistered') settleLocalFace(staffId);
    close();
    void call(()=>myPriorPunchesAction()).then(x=>{if(x.ok)setPrior(x.issues);});
    toast(r.message ?? '記録しました'); // 新しい画面は打刻の返事と一緒に届く
  });
  const goNow = () => { const c = countRef.current; if (!c) return; countRef.current = null; setCount(null); record(faceStep ?? '', c.f); };
  useEffect(() => {
    if (!count) return;
    if (count.n <= 0) { goNow(); return; }
    const t = setTimeout(() => setCount((c) => (c ? { ...c, n: c.n - 1 } : c)), 1000);
    return () => clearTimeout(t);
  }, [count]); // eslint-disable-line
  const submit = (v: string) => {
    if (!face || faceDone) return record(v, faceDone ?? undefined);
    start(async () => {
      const r = await call(() => checkPunchCodeAction(v));
      if (!r.ok) { setErr(r.error); setCode(''); return; }
      setErr(''); setFaceStep(v);
    });
  };

  const beginPunch=(k:PunchKind)=>{
    setReview(null);setErr('');setCode('');setFaceDone(null);setKind(k);
    // 退勤と、この端末に顔を登録済みの人は、すぐカメラへ
    if(k==='out'||(face&&getLocalFace(staffId))){if(face)setFaceStep('');else record('',undefined,k);}
  };
  const checkPrior=async(k:PunchKind)=>{
    if(checkingPrior||pending)return;
    setCheckingPrior(true);
    try{
      const r=await call(()=>myPriorPunchesAction(),4000);
      if(r.ok){setPrior(r.issues);if(r.issues.some(x=>!x.pending)){setReview({kind:k,issues:r.issues,unavailable:false});return;}}
      else {setReview({kind:k,issues:prior,unavailable:true});return;}
      beginPunch(k);
    }finally{setCheckingPrior(false);}
  };
  return (
    <>
      <Clock />
      {prior.length>0&&<div className={`banner ${prior.some(x=>!x.pending)?'bad':'warn'}`} role="status"><span><b>過去の打刻：未解決 {prior.filter(x=>!x.pending).length}日／承認待ち {prior.filter(x=>x.pending).length}日</b>　{prior.slice(0,5).map(x=><span key={x.date}><Link href={issueHref(x.date)}>{x.date} {PRIOR_LABEL[x.reason]}{x.pending?'（承認待ち）':''}</Link>　</span>)}</span></div>}
      {review&&<div className="scrim"><div className="modal" role="dialog" aria-modal="true" aria-label="過去の打刻の確認">
        <PriorPunchReview mobile issues={review.issues} count={review.issues.filter(x=>!x.pending).length} pending={review.issues.filter(x=>x.pending).length} unavailable={review.unavailable} onClose={()=>setReview(null)} onContinue={()=>beginPunch(review.kind)}/>
      </div></div>}
      <PunchButtons breaks={breaks} allowed={allowed} reClockIn={reClockIn} disabled={pending||checkingPrior||!!review} onPunch={k=>void checkPrior(k)} />
      {checkingPrior&&<p className="sub" role="status">過去の打刻を確認しています…</p>}
      {kind && (
        <div className="scrim" onClick={(e) => e.target === e.currentTarget && close()}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="pc">
            <h3 id="pc">{kind === 'in' && reClockIn ? 'もう一度出勤' : PUNCH_LABEL[kind]}</h3>
            {faceStep !== null ? (
              <>
                {pending ? <p className="sub" style={{ textAlign: 'center' }}>記録しています…</p>
                  : count ? <>
                    <div className="fp-count" role="status" style={{ textAlign: 'center' }}><b className="num">{count.n}</b>秒後に出勤します</div>
                    <div className="row" style={{ gap: 8, justifyContent: 'center' }}><button type="button" className="btn primary big" onClick={goNow}>すぐ出勤</button></div>
                  </>
                  : <FaceStep photosEnabled={photosEnabled} staffId={staffId} onResult={(f) => (kind === 'in' && f.r === 'ok' ? setCount({ f, n: 3 }) : record(faceStep, f))} />}
              </>
            ) : (
              <>
                <p className="meta">打刻コード（4桁）を入れると{face && !faceDone ? '、顔の確認に進みます' : '記録します'}。{kind === 'out' && '間違えて退勤しても、あとで「もう一度出勤」できます。'}</p>
                <Keypad value={code} onChange={setCode} onDone={submit} disabled={pending} />
              </>
            )}
            {pending && faceStep === null && <p className="sub" style={{ textAlign: 'center' }}>確認しています…</p>}
            {err && <p className="err" role="alert" style={{ textAlign: 'center' }}>{err}</p>}
            <div className="actions"><button className="btn" onClick={close}>やめる</button></div>
          </div>
        </div>
      )}
      {toastNode}
    </>
  );
}
