'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { terminalPriorPunchesAction } from '@/app/prior-punch-actions';
import { PriorPunchReview } from '@/components/PriorPunchReview';
import type {PriorIssue} from '@/lib/prior-punch';
import { terminalStateAction, terminalPunchAction, checkPunchCodeAction } from '@/app/actions';
import { allowedActualPunches } from '@/lib/work-rules';
import { lastKind, shownPunches, type PunchKind } from '@/lib/calc';
import { detectFace, loadFace, faceBackend, freezeFaceFrame } from '@/lib/face-client';
import { getLocalFace, identify, saveLocalFace, settleLocalFace, PASS_THRESHOLD } from '@/lib/face-local';
import { Keypad } from '@/components/Keypad';
import { PUNCH_LABEL } from '@/components/PunchLog';
import { call } from '@/lib/call';
import { useCameraSession } from '@/lib/use-camera-session';
import { CAMERA_MESSAGES } from '@/lib/camera-session';
import { PHOTO_NOTICE, PHOTO_NOTICE_TEXT } from '@/lib/punch-photo';

/**
 * 顔パス打刻（店舗に置いた会社のiPhone用）。
 * カメラを動かし続け、近づいた人の顔をこの端末に登録された顔と比べて本人を見分ける。
 *  - 今日まだ打刻していない人 → 3秒後に自動で出勤
 *  - 勤務中・休憩中・退勤後の人 → 休憩・退勤・もう一度出勤のボタンを出す
 *  - 登録されていない顔 → 「はじめての方」から、名前と打刻コードで本人が登録
 * 顔の特徴は端末内。写真保存が有効な場合は本人選択の打刻時に照合画像だけを送る。
 */
type Row = { id: number; name: string; date?: string; punches?: { kind: PunchKind; minute: number }[] };
type Found = { id: number; name: string; date: string; punches: { kind: PunchKind; minute: number }[]; dist: number | null; registered: boolean; code: string; photo?:string; prior?:{issues:PriorIssue[];count:number;pending:number;unavailable:boolean}; pendingReview?:number };
type Phase =
  | { t: 'scan' } | { t: 'loading'; name: string } | { t: 'found'; f: Found; countdown: number | null }
  | { t: 'done'; text: string; bad?: boolean } | { t: 'unknown' }
  | { t: 'reg-name' } | { t: 'reg-code'; row: Row } | { t: 'reg-consent'; row: Row; code: string } | { t: 'reg-capture'; row: Row; code: string };

const MIN_SIZE = 0.22; // 画面の幅に対する顔の幅。これより小さい（遠い）顔は無視する
const AUTO_SEC = 3; // 出勤までの秒数
const SURE = 0.38; // これより近く、2番目の人と十分離れていれば1回の判定で確定（速い）
const GONE_MS = 1200; // 打刻した人がカメラの前から離れたとみなす時間
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hm = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;

export function FacePass({ rows, onPunched, onNameMode, photosEnabled = false }: { photosEnabled?:boolean; rows: Row[]; onPunched: () => void; onNameMode: () => void }) {
  const video = useRef<HTMLVideoElement>(null);

  const [ready, setReady] = useState(false);
  const modelAlive=useRef(false), modelSeq=useRef(0);
  const prepareModel=useCallback(async()=>{
    const seq=++modelSeq.current;
    try{await loadFace();if(modelAlive.current&&seq===modelSeq.current)setReady(true);}
    catch{if(modelAlive.current&&seq===modelSeq.current)setErr('顔の判定の準備ができませんでした。通信を確認し、カメラを再起動してください。');}
  },[]);
  const [phase, setPhaseState] = useState<Phase>({ t: 'scan' });
  const phaseRef = useRef<Phase>({ t: 'scan' });
  const setPhase = (p: Phase) => { phaseRef.current = p; setPhaseState(p); };
  const [hint, setHint] = useState('');
  const [pin, setPin] = useState('');
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState('');
  // 打刻した人は、カメラの前にいる間だけ無視する（離れたらすぐ次の判定ができる）
  const ignore = useRef<{ id: number; until: number; seen: number } | null>(null);
  const streak = useRef<{ id: number; n: number; unknown: number }>({ id: 0, n: 0, unknown: 0 });
  const [speed, setSpeed] = useState<number | null>(null);
  const lastHint = useRef('');
  const speedAt = useRef(0);
  const punchInFlight=useRef(false),foundSeq=useRef(0),scanInFlight=useRef(false);
  const {snapshot:camera,ref:cameraRef,retry,devices,selectedDevice,selectDevice}=useCameraSession(video,()=>{
    foundSeq.current++;streak.current={id:0,n:0,unknown:0};
    if(!punchInFlight.current)setPhase({t:'scan'});
  });
  const cam=camera.status==='live'?'on':camera.status==='starting'?'starting':'error';

  // カメラ・顔の判定の準備、画面を消さない
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null, alive = true;
    modelAlive.current=true;void prepareModel();
    const wake = async () => { try { const next = await (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen') ?? null; if(alive){lock?.release().catch(()=>{});lock=next;}else next?.release().catch(()=>{}); } catch { /* 対応していない端末 */ } };
    wake();
    const onVis = () => { if (document.visibilityState === 'visible') wake(); };
    document.addEventListener('visibilitychange', onVis);
    navigator.storage?.persist?.().catch(() => {}); // 登録した顔が消されにくいように
    return () => { alive = false; modelAlive.current=false;modelSeq.current++;lock?.release().catch(() => {}); document.removeEventListener('visibilitychange', onVis); };
  }, [prepareModel]);

  // 置きっぱなしの端末なので、映像が切れた・ほかで使用中のときは自分でつなぎ直す（許可の拒否は対象外）
  const retryRef=useRef(retry);retryRef.current=retry;
  const failures=useRef(0);
  useEffect(()=>{
    if(camera.status==='live'){const t=setTimeout(()=>{failures.current=0;},30000);return()=>clearTimeout(t);}
    if(camera.status!=='paused'&&!(camera.status==='error'&&(camera.message===CAMERA_MESSAGES.stalled||camera.message===CAMERA_MESSAGES.busy)))return;
    // 画面が消えている間は待ち、表示に戻ってからつなぎ直す
    const t=setInterval(()=>{if(document.visibilityState==='visible'){failures.current++;retryRef.current();}},failures.current<3?4000:30000);
    return()=>clearInterval(t);
  },[camera]);

  const back = useCallback((coolId?: number, maxSec = 8) => {
    foundSeq.current++;
    // coolId＝0 は「登録されていない顔」の案内を閉じたとき（しばらく同じ案内を出さない）
    if (coolId !== undefined) ignore.current = { id: coolId, until: Date.now() + maxSec * 1000, seen: Date.now() };
    streak.current = { id: 0, n: 0, unknown: 0 };
    setPin(''); setAgree(false); setErr('');
    setPhase({ t: 'scan' });
  }, []);

  const punch = useCallback(async (f: Found, kind: PunchKind, savePhoto=false) => {
    const active=phaseRef.current;
    if(active.t!=='found'||active.f!==f)return;
    if(punchInFlight.current)return; punchInFlight.current=true;
    if(!await cameraRef.current?.settle()){punchInFlight.current=false;back();return;}
    if(phaseRef.current!==active){punchInFlight.current=false;return;}
    setPhase({ t: 'loading', name: f.name });
    const photo=photosEnabled&&savePhoto?{jpeg:f.photo??'',source:'camera' as const,notice:PHOTO_NOTICE}:undefined;
    const r = await call(() => terminalPunchAction(f.id, f.code, kind, getLocalFace(f.id)?.re ? { r: 'reregistered', dist: f.dist ?? undefined, photo } : f.registered ? { r: 'registered',photo } : { r: 'ok', dist: f.dist ?? undefined,photo }));
    punchInFlight.current=false;
    setPhase({ t: 'done', text: r.ok ? `${f.name}さん　${r.message}` : r.error, bad: !r.ok });
    if (r.ok) { settleLocalFace(f.id); onPunched(); }
    // 打刻した人は、前に立ち続けていても2秒たてば（離れて戻ればすぐ）また画面を出す
    setTimeout(() => { if (phaseRef.current.t === 'done') back(f.id, 2); }, 1500);
  }, [back, onPunched,photosEnabled]);

  // 本人とわかったら、その人の今日の状態を読み、出勤前なら自動で出勤へ
  const found = useCallback(async (row: Row, dist: number | null, registered = false, code = '', photo?:string) => {
    // No automatic countdown from the cached row before checking old missing punches.
    const seq=++foundSeq.current,generation=cameraRef.current?.generation();
    setPhase({t:'loading',name:row.name});
    const [x,prior]=await Promise.all([call(()=>terminalStateAction(row.id)),call(()=>terminalPriorPunchesAction(row.id),4000)]);
    const cur=phaseRef.current;
    if(seq!==foundSeq.current||cur.t!=='loading'||cur.name!==row.name)return;
    // 映像が途切れていたら「確認しています…」のまま止めず、読み取りに戻す
    const steady=await cameraRef.current?.settle(generation);
    if(seq!==foundSeq.current||phaseRef.current!==cur)return;
    if(!steady){back();return;}
    if(!x.ok&&!row.punches){setPhase({t:'done',text:x.error,bad:true});setTimeout(()=>back(row.id),3000);return;}
    const punches=x.ok?x.punches:row.punches??[],date=x.ok?x.date:row.date??'';
    const review=(!prior.ok||prior.count>0)?{issues:prior.ok?prior.issues:[],count:prior.ok?prior.count:0,pending:prior.ok?prior.pending:0,unavailable:!prior.ok}:undefined;
    setPhase({t:'found',f:{id:row.id,name:row.name,date,punches,dist,registered,code,photo,prior:review,pendingReview:prior.ok?prior.pending:0},countdown:x.ok&&!review&&!photosEnabled&&punches.length===0?AUTO_SEC:null});
  }, [back,photosEnabled]);

  // 自動出勤のカウントダウン
  useEffect(() => {
    if (phase.t !== 'found' || phase.countdown === null) return;
    if(!cameraRef.current?.usable()){back();return;}
    if (phase.countdown <= 0) { punch(phase.f, 'in'); return; }
    const t = setTimeout(() => { const p = phaseRef.current; if (p.t === 'found' && p.countdown !== null) setPhase({ ...p, countdown: p.countdown - 1 }); }, 1000);
    return () => clearTimeout(t);
  }, [phase, punch]);
  // ボタンが出たまま放置されたら戻る
  useEffect(() => {
    if (phase.t !== 'found' || phase.countdown !== null) return;
    const id = phase.f.id;
    const t = setTimeout(() => { if (phaseRef.current.t === 'found') back(id, 10); }, phase.f.prior ? 45000 : 15000);
    return () => clearTimeout(t);
  }, [phase, back]);
  useEffect(() => {
    if (phase.t !== 'unknown') return;
    const t = setTimeout(() => { if (phaseRef.current.t === 'unknown') back(0, 8); }, 8000);
    return () => clearTimeout(t);
  }, [phase, back]);

  // 顔を探し続ける（前の判定が終わったらすぐ次。何もいないときは少し間をあける）
  useEffect(() => {
    if (!ready || cam !== 'on') return;
    let alive = true;
    const generation=camera.generation;
    (async () => {
      while (alive) {
        const p = phaseRef.current, v = video.current;
        if (!v || scanInFlight.current || !cameraRef.current?.fresh(generation) || (p.t !== 'scan' && p.t !== 'reg-capture')) { await sleep(200); continue; }
        let gap = 120;
        const t0 = performance.now();
        scanInFlight.current=true;
        try {
          const r = await detectFace(freezeFaceFrame(v), MIN_SIZE,photosEnabled);
          // 判定に時間がかかっただけなら読み取りを続ける（ここで抜けると二度と読み取らない）
          if (!await cameraRef.current?.settle(generation) || !alive) continue;
          const cur = phaseRef.current;
          // A registration/cancel or other UI change invalidates an in-flight frame.
          if(cur!==p)continue;
          if ('err' in r) {
            streak.current.n = 0;
            const h = r.err === 'many' ? '1人ずつカメラの前に立ってください' : r.err === 'far' ? 'もう少しカメラに近づいてください' : '';
            if (h === lastHint.current) setHint(h); // 2回続けて同じときだけ変える（文字がちらつかないように）
            lastHint.current = h;
            if (r.err === 'noface') gap = 250;
          } else {
            setHint(''); lastHint.current = '';
            const now0 = performance.now();
            if (now0 - speedAt.current > 3000) { speedAt.current = now0; setSpeed(Math.round(now0 - t0)); } // 表示の書き換えは3秒に1回まで
            if (cur.t === 'reg-capture') {
              saveLocalFace(cur.row.id, r.d);
              await found(cur.row, null, true, cur.code,r.photo);
            } else if (cur.t === 'scan') {
              const m = identify(r.d);
              const now = Date.now(), ig = ignore.current;
              if (ig && now > ig.until) ignore.current = null;
              if (ig && ig.id && now - ig.seen > GONE_MS) ignore.current = null; // 前から離れた
              if (!m || m.dist >= PASS_THRESHOLD) {
                streak.current.n = 0;
                if (ignore.current && !ignore.current.id) { /* 未登録の案内を閉じた直後 */ } else if (++streak.current.unknown >= 3) setPhase({ t: 'unknown' });
              } else if (ignore.current && ignore.current.id === m.staffId) {
                ignore.current.seen = now; // 打刻した人がまだ前にいる
                streak.current = { id: 0, n: 0, unknown: 0 };
              } else {
                streak.current.unknown = 0;
                const st = streak.current;
                if (st.id === m.staffId) st.n++; else { st.id = m.staffId; st.n = 1; }
                const sure = m.dist < SURE && m.second - m.dist > 0.08;
                if (sure || st.n >= 2) {
                  const row = rows.find((x) => x.id === m.staffId);
                  if (row) { streak.current = { id: 0, n: 0, unknown: 0 }; await found(row, m.dist,false,'',r.photo); }
                }
              }
            }
          }
        } catch { gap = 500; }
        finally { scanInFlight.current=false; }
        await sleep(gap);
      }
    })();
    return () => { alive = false; };
  }, [ready, cam, camera.generation, rows, found,photosEnabled]);

  const p = phase;
  const greet = () => { const h = new Date().getHours(); return h < 11 ? 'おはようございます' : h < 17 ? 'こんにちは' : 'おつかれさまです'; };
  return (
    <div className="fp">
      {photosEnabled&&<p className="sub" style={{textAlign:'center'}}>{PHOTO_NOTICE_TEXT} 写真保存は打刻ボタンで選択した場合のみです。</p>}
      <div className={`fp-cam${p.t === 'found' || p.t === 'done' || p.t === 'loading' ? ' dim' : ''}`}>
        <video ref={video} autoPlay playsInline muted aria-label="カメラの映像" />
        <i className="faceguide" aria-hidden />
        <div className="fp-status" aria-live="polite">
          {cam === 'error' ? camera.message || camHelp()
            : cam === 'starting' ? camera.message || '顔パスを準備しています…' : !ready ? '顔の判定を準備しています…'
            : p.t === 'reg-capture' ? `${p.row.name}さん、カメラに顔を向けてください（自動で登録します）`
            : hint || 'カメラに顔を近づけてください'}
          {cam === 'on' && ready && p.t === 'scan' && <small className="fp-mask">マスクの方は、一瞬マスクを下げてカメラを見てください</small>}
          {speed !== null && <small className="fp-speed">判定 {(speed / 1000).toFixed(2)}秒・{faceBackend === 'webgl' ? 'GPU' : faceBackend.toUpperCase()}</small>}
        </div>
        {(p.t === 'found' || p.t === 'loading' || p.t === 'done') && (
          <div className={`fp-card${p.t === 'done' && p.bad ? ' bad' : ''}`} role="dialog" aria-live="assertive">
            {p.t === 'loading' && <><b className="fp-name">{p.name}さん</b><span className="sub">確認しています…</span></>}
            {p.t === 'done' && <b className="fp-done">{p.bad ? '⚠ ' : '✓ '}{p.text}</b>}
            {p.t === 'found' && (() => {
              const lk = lastKind(shownPunches(p.f.punches, p.f.date));
              const last = p.f.punches[p.f.punches.length - 1];
              return (
                <>
                  <b className="fp-name">{p.f.name}さん</b>
                  {photosEnabled&&<p className="sub">{PHOTO_NOTICE_TEXT}</p>}
                  <span className="sub">{greet()}{p.f.registered ? '（この端末に顔を登録しました）' : ''}</span>
                  {p.f.prior ? <PriorPunchReview issues={p.f.prior.issues} count={p.f.prior.count} pending={p.f.prior.pending} unavailable={p.f.prior.unavailable} onClose={()=>back(p.f.id,15)} onContinue={()=>setPhase({...p,f:{...p.f,prior:undefined},countdown:null})}/> : <>
                  {!!p.f.pendingReview&&<p className="sub">過去の修正申請が{p.f.pendingReview}日分、承認待ちです（再申請不要）。</p>}
                  {p.countdown !== null ? (
                    <>
                      <div className="fp-count"><b className="num">{p.countdown}</b>秒後に出勤します</div>
                      <div className="row" style={{ gap: 8, justifyContent: 'center' }}>
                        <button className="btn primary big" onClick={() => punch(p.f, 'in')}>すぐ出勤</button>
                        <button className="btn big" onClick={() => back(p.f.id, 15)}>やめる（別の人です）</button>
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="sub">{last ? `最後の打刻：${PUNCH_LABEL[last.kind]} ${hm(last.minute)}` : ''}</span>
                      <div className="fp-btns">
                        {allowedActualPunches(p.f.punches, p.f.date).map((k) => (
                          <div key={k}><button className={`pbtn p-${k}`} onClick={() => punch(p.f, k,photosEnabled)}>{k === 'in' && lk === 'out' ? 'もう一度出勤' : PUNCH_LABEL[k]}{photosEnabled?'（写真保存）':''}</button>{photosEnabled&&<button className="btn ghost" onClick={()=>punch(p.f,k,false)}>{PUNCH_LABEL[k]}（写真なし）</button>}</div>
                        ))}
                      </div>
                      <button className="btn" onClick={() => back(p.f.id, 15)}>閉じる（別の人です）</button>
                    </>
                  )}</>}
                </>
              );
            })()}
          </div>
        )}
          {p.t === 'unknown' && (
            <div className="fp-card fp-unknown" role="dialog">
              <b>この端末に登録されていない顔です</b>
              <p className="sub" style={{ margin: 0 }}>はじめての方は顔を登録してください（登録はマスクを外して）。登録済みなのに見分けられないときは、マスクや帽子を外してもう一度立つか、名前を選んで打刻できます。</p>
              <div className="row" style={{ gap: 8, justifyContent: 'center' }}>
                <button className="btn primary" onClick={() => setPhase({ t: 'reg-name' })}>顔を登録する</button>
                <button className="btn" onClick={onNameMode}>名前を選んで打刻</button>
                <button className="btn ghost" onClick={() => back(0, 8)}>戻る</button>
              </div>
            </div>
          )}
      </div>

      {devices.length>1&&<label className="row" style={{gap:8,justifyContent:'center'}}>使用するカメラ<select className="sel" aria-label="使用するカメラ" disabled={punchInFlight.current} value={selectedDevice} onChange={e=>{back();selectDevice(e.target.value)}}><option value="">自動選択</option>{devices.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}</select></label>}
      <div className="row" style={{gap:8,justifyContent:'center'}}>
        <button className="btn" type="button" disabled={punchInFlight.current} onClick={()=>{back();retry();if(!ready)void prepareModel();}}>カメラを再起動</button>
        {cam!=='on'&&<button className="btn primary" type="button" onClick={onNameMode}>名前を選んで打刻（店長確認）</button>}
      </div>
      {p.t === 'reg-name' && (
        <div className="fp-panel">
          <b>顔の登録：自分の名前を押してください</b>
          <div className="termgrid" style={{ marginTop: 8 }}>
            {rows.map((r) => <button key={r.id} className="tcard" onClick={() => { setPin(''); setErr(''); setPhase({ t: 'reg-code', row: r }); }}><b>{r.name}</b></button>)}
          </div>
          <div className="row" style={{ marginTop: 8 }}><button className="btn ghost" onClick={() => back()}>やめる</button></div>
        </div>
      )}
      {p.t === 'reg-code' && (
        <div className="fp-panel narrowpanel">
          <b>{p.row.name}さん：打刻コード（4桁）を入れてください</b>
          <Keypad value={pin} onChange={setPin} onDone={async (v) => {
            const r = await call(() => checkPunchCodeAction(v));
            if (!r.ok) { setErr(r.error); setPin(''); return; }
            setErr(''); setAgree(false); setPhase({ t: 'reg-consent', row: p.row, code: v });
          }} />
          {err && <p className="err" style={{ textAlign: 'center' }}>{err}</p>}
          <div className="row"><button className="btn ghost" onClick={() => back()}>やめる</button></div>
        </div>
      )}
      {p.t === 'reg-consent' && (
        <div className="fp-panel narrowpanel">
          <div className="consent">
            <b>{p.row.name}さんの顔をこの端末に登録します</b>
            <ul>
              <li>目的：勤怠打刻の本人確認（顔パス）だけに使います</li>
              <li>顔の特徴を表す数値はこの端末だけに保存します。</li>
              {photosEnabled?<li>{PHOTO_NOTICE_TEXT}</li>:<li>写真は保存しません。</li>}
              <li>登録すると、次からはカメラの前に立つと本人確認を行います</li>
              <li>マスクを外して、正面からカメラを見てください</li>
            </ul>
            <label><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> 内容を理解し、同意します</label>
          </div>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="btn primary" disabled={!agree} onClick={() => setPhase({ t: 'reg-capture', row: p.row, code: p.code })}>カメラで顔を登録</button>
            <button className="btn ghost" onClick={() => back()}>やめる</button>
          </div>
        </div>
      )}
      {p.t === 'reg-capture' && (
        <div className="row" style={{ justifyContent: 'center' }}><button className="btn ghost" onClick={() => back()}>やめる</button></div>
      )}

      {/* 下のボタンの場所はいつも空けておく（出たり消えたりで画面が上下にぶれないように） */}
      {(p.t === 'scan' || p.t === 'unknown' || p.t === 'found' || p.t === 'loading' || p.t === 'done') && (
        <div className="row fp-foot" style={p.t === 'scan' || p.t === 'unknown' ? undefined : { visibility: 'hidden' }} aria-hidden={p.t === 'scan' || p.t === 'unknown' ? undefined : true}>
          <button className="btn" onClick={() => setPhase({ t: 'reg-name' })}>はじめての方（顔の登録）</button>
          <button className="btn" onClick={onNameMode}>名前を選んで打刻</button>
        </div>
      )}
      {err && p.t === 'scan' && <p className="err" style={{ textAlign: 'center' }}>{err}</p>}
    </div>
  );
}

/** カメラを使えないときの案内（端末ごとに、どこで許可するかを変える） */
function camHelp() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)) return 'カメラを使えません。iPhone・iPadの「設定」→「Safari」→「カメラ」で「許可」にして、開き直してください。';
  if (/Android/.test(ua)) return 'カメラを使えません。アドレスバーの左の鍵のマークから、このサイトのカメラを「許可」にして、開き直してください。';
  return 'カメラを使えません。ブラウザのアドレスバーの左のマークから、このサイトのカメラを「許可」にして開き直してください（カメラがつながっているかも確かめてください）。';
}
