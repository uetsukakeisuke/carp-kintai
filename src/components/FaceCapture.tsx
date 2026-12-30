'use client';
import { useEffect, useRef, useState } from 'react';
import { describeFace, fileToCanvas, loadFace, FACE_ERR, freezeFaceFrame } from '@/lib/face-client';
import { useCameraSession } from '@/lib/use-camera-session';

const FRAME_WAIT='新しいカメラ映像を待っています。映像が動いてからもう一度撮影してください。';
const hidden=()=>document.visibilityState==='hidden';
const INTERRUPTED='撮影中にカメラが中断しました。映像を確認してもう一度撮影してください。';

/** ライブ映像を明示操作で撮影。ファイル選択とは別にし、古い映像・二重照合を拒否する。 */
export function FaceCapture({ onDone, onSkip, skipLabel, busyText = '照合しています…', capturePhoto = false, autoMatch }: {
  /** 渡すと、映像を見続けて一致した時点で自動で進む（撮影ボタンは予備になる） */
  autoMatch?: (d: number[]) => boolean;
  onDone: (d: number[], jpeg?:string, source?:'camera'|'file') => void; capturePhoto?:boolean; onSkip?: () => void; skipLabel?: string; busyText?: string;
}) {
  const video=useRef<HTMLVideoElement>(null), input=useRef<HTMLInputElement>(null);
  const {snapshot,ref:session,retry,stop,devices,selectedDevice,selectDevice}=useCameraSession(video);
  const [err,setErr]=useState('');
  const [busy,setBusy]=useState(false);
  const doneRef=useRef(false), mounted=useRef(true), busyRef=useRef(false);
  const finish=(d:number[],jpeg?:string,source?:'camera'|'file')=>{
    if(doneRef.current||!mounted.current)return;
    doneRef.current=true;
    stop();onDone(d,capturePhoto?jpeg:undefined,source);
  };
  useEffect(()=>{
    mounted.current=true;
    let alive=true;
    void loadFace().catch(()=>{if(alive)setErr(FACE_ERR.load);});
    return()=>{alive=false;mounted.current=false;};
  },[]);
  const begin=()=>{
    if(doneRef.current||!mounted.current||busyRef.current)return false;
    busyRef.current=true;setBusy(true);setErr('');return true;
  };
  const end=()=>{busyRef.current=false;if(mounted.current)setBusy(false);};
  const onCamera=async()=>{
    const v=video.current,s=session.current,g=snapshot.generation;
    if(doneRef.current||busyRef.current)return;
    if(!v||!s||hidden()){setErr(FRAME_WAIT);return;}
    if(!begin())return;
    try{
      if(!await s.settle(g)||hidden()){setErr(FRAME_WAIT);return;}
      if(!mounted.current||doneRef.current)return;
      // The same frozen frame is used for matching and optional consented evidence.
      // No file input, native picker, or file save is involved in this operation.
      const frame=freezeFaceFrame(v);
      const r=await describeFace(frame,capturePhoto,auto);
      if(!mounted.current||doneRef.current)return;
      if(!await s.settle(g)||session.current!==s||hidden()){setErr(INTERRUPTED);return;}
      if(!mounted.current||doneRef.current)return;
      if('d'in r)finish(r.d,r.photo,'camera');else setErr(FACE_ERR[r.err]);
    }catch{if(mounted.current&&!doneRef.current)setErr(FACE_ERR.load);}
    finally{end();}
  };
  const onFile=async(f:File|undefined)=>{
    if(!f||!begin())return;
    // Explicit fallback only; no simultaneous getUserMedia session.
    stop();
    try{
      const r=await describeFace(await fileToCanvas(f),capturePhoto);
      if(!mounted.current||doneRef.current)return;
      if('d'in r)finish(r.d,r.photo,'file');else setErr(FACE_ERR[r.err]);
    }catch{if(mounted.current&&!doneRef.current)setErr(FACE_ERR.load);}
    finally{end();}
  };
  // 自動で照合：一致したときだけ進む。一致しないときは案内を出して見続け、勝手に不一致で打刻しない
  const matchRef=useRef(autoMatch);matchRef.current=autoMatch;
  const finishRef=useRef(finish);finishRef.current=finish;
  const auto=!!autoMatch;
  const [autoHint,setAutoHint]=useState('');
  useEffect(()=>{
    if(!auto||snapshot.status!=='live')return;
    let alive=true,miss=0,none=0;
    const g=snapshot.generation,wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
    void(async()=>{
      while(alive&&!doneRef.current){
        const v=video.current,s=session.current;
        if(!v||!s||busyRef.current||hidden()||!await s.settle(g)){await wait(200);continue;}
        try{
          const r=await describeFace(freezeFaceFrame(v),capturePhoto,true);
          if(!alive||doneRef.current)return;
          if(busyRef.current||!await s.settle(g)||hidden()||!alive)continue;
          if('d'in r){
            none=0;
            if(matchRef.current?.(r.d)){finishRef.current(r.d,r.photo,'camera');return;}
            if(++miss>=3)setAutoHint('登録した顔と一致しません。マスクや帽子を外し、正面から映してください。');
          }else if(r.err==='many'){setAutoHint(FACE_ERR.many);}
          else if(++none>=8)setAutoHint('顔が見つかりません。明るい場所で、顔を枠に入れてください。');
        }catch{await wait(500);}
        await wait(150);
      }
    })();
    return()=>{alive=false;};
  },[auto,snapshot.status,snapshot.generation,capturePhoto,session]);
  const openFile=()=>{
    if(doneRef.current||busyRef.current||!input.current)return;
    // Prevent native camera / photo library and getUserMedia competing on phones.
    stop();setErr('');input.current.value='';input.current.click();
  };
  const restart=()=>{if(!doneRef.current&&!busyRef.current){setErr('');retry();}};
  useEffect(()=>{
    const el=input.current;if(!el)return;
    const cancel=()=>{if(!doneRef.current&&!busyRef.current){setErr('');retry();}};
    el.addEventListener('cancel',cancel);
    return()=>el.removeEventListener('cancel',cancel);
  },[retry]);
  const live=snapshot.status==='live', starting=snapshot.status==='starting';
  return <div className="facecap">
    <div className="facecam" style={{display:live||starting?'':'none'}}>
      <video ref={video} autoPlay playsInline muted aria-label="カメラの映像" />
      <i className="faceguide" aria-hidden />
      <span className={`facecam-msg${err?' warn':''}`} role="status">
        {busy?busyText:starting?(snapshot.message||'カメラを準備しています…'):err||(auto?autoHint||'顔を枠に入れてください（自動で進みます）':'顔を枠に入れて「写真を撮る」を押してください。')}
      </span>
    </div>
    {!live&&!starting&&<p className="sub" role="status" style={{margin:0}}>{busy?busyText:snapshot.message||'カメラを再起動するか、画像ファイルを選択してください。'}</p>}
    {devices.length>1&&<label className="row" style={{gap:6}}>使用するカメラ<select className="sel" aria-label="使用するカメラ" disabled={busy} value={selectedDevice} onChange={e=>{if(!busyRef.current&&!doneRef.current){setErr('');selectDevice(e.target.value);}}}><option value="">自動選択</option>{devices.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}</select></label>}
    <button type="button" className={auto?'btn':'btn primary'} disabled={!live||busy} data-testid="face-camera-capture" style={{minHeight:46}} onClick={()=>void onCamera()}>{busy?busyText:auto?'自動で進まないときは写真を撮る':'写真を撮る'}</button>
    <p className="sub" style={{textAlign:'center',margin:0}}>{auto?'写真を撮って一致しないときは、店長の確認待ちになります。':'「写真を撮る」は上のカメラ映像をその場で撮影します。'}映像が出ない場合はカメラの再起動、別のカメラ、画像ファイルの選択、顔なし打刻をお試しください。</p>
    <div className="row" style={{gap:8,justifyContent:'center'}}>
      <button type="button" className="btn" disabled={busy} onClick={restart}>カメラを再起動</button>
      <button type="button" className="btn" disabled={busy} onClick={openFile}>画像ファイルを選択</button>
      <input ref={input} type="file" accept="image/*" hidden disabled={busy} onChange={e=>void onFile(e.target.files?.[0])} data-testid="face-file"/>
      {onSkip&&<button type="button" className="btn ghost" onClick={()=>{if(doneRef.current||!mounted.current)return;doneRef.current=true;stop();onSkip();}}>{skipLabel??'顔なしで続ける'}</button>}
    </div>
    {err&&!live&&<p className="err" role="alert" style={{textAlign:'center',margin:0}}>{err}</p>}
  </div>;
}
