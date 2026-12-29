'use client';
import { useEffect, useRef, useState } from 'react';
import { describeFace, fileToCanvas, loadFace, FACE_ERR, freezeFaceFrame } from '@/lib/face-client';
import { useCameraSession } from '@/lib/use-camera-session';

/** カメラが止まった場合は映像が復旧するまで照合せず、写真・管理者確認の手段を維持する。 */
export function FaceCapture({ onDone, onSkip, skipLabel, busyText = '照合しています…', capturePhoto = false }: {
  onDone: (d: number[], jpeg?:string, source?:'camera'|'file') => void; capturePhoto?:boolean; onSkip?: () => void; skipLabel?: string; busyText?: string;
}) {
  const video=useRef<HTMLVideoElement>(null);
  const {snapshot,ref:session,retry,stop,devices,selectedDevice,selectDevice}=useCameraSession(video);
  const [err,setErr]=useState('');
  const [busy,setBusy]=useState(false);
  const doneRef=useRef(false), mounted=useRef(true);
  const lastErr=useRef('');
  const detectionRef=useRef(false);
  const finish=(d:number[],jpeg?:string,source?:'camera'|'file')=>{
    if(doneRef.current||!mounted.current)return;
    doneRef.current=true;stop();onDone(d,jpeg,source);
  };
  useEffect(()=>{
    mounted.current=true;
    let alive=true;
    void loadFace().catch(()=>{if(alive)setErr(FACE_ERR.load);});
    return()=>{alive=false;mounted.current=false;};
  },[]);
  // A generation change invalidates a result from an older camera, including
  // one that was paused during app switching / an OS camera dialog.
  useEffect(()=>{
    if(snapshot.status!=='live')return;
    let alive=true;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const loop=async()=>{
      const v=video.current,s=session.current,g=snapshot.generation;
      let took=0;
      if(alive&&!doneRef.current&&!detectionRef.current&&v&&s?.usable(g)){
        detectionRef.current=true;
        const t0=performance.now();
        try{
          const r=await describeFace(capturePhoto?freezeFaceFrame(v):v,capturePhoto);
          if(!alive||doneRef.current||!s.usable(g))return;
          if('d'in r){finish(r.d,r.photo,'camera');return;}
          const m=FACE_ERR[r.err];
          if(m===lastErr.current)setErr(m);
          lastErr.current=m;
        }catch{if(alive&&s.usable(g))setErr(FACE_ERR.load);}
        finally{detectionRef.current=false;took=performance.now()-t0;
          if(alive&&!doneRef.current)timer=setTimeout(loop,Math.max(800,Math.min(took*2,4000)));
        }
        return;
      }
      if(alive&&!doneRef.current)timer=setTimeout(loop,800);
    };
    timer=setTimeout(loop,200);
    return()=>{alive=false;if(timer!==undefined)clearTimeout(timer);};
  },[snapshot.status,snapshot.generation,capturePhoto]);
  const onFile=async(f:File|undefined)=>{
    if(!f||doneRef.current)return;
    // Native camera and getUserMedia must not compete on iOS/Android.
    stop();setBusy(true);setErr('');
    try{
      const r=await describeFace(await fileToCanvas(f),capturePhoto);
      if(!mounted.current||doneRef.current)return;
      if('d'in r)finish(r.d,r.photo,'file');else setErr(FACE_ERR[r.err]);
    }catch{if(mounted.current&&!doneRef.current)setErr(FACE_ERR.load);}
    finally{if(mounted.current)setBusy(false);}
  };
  const live=snapshot.status==='live', starting=snapshot.status==='starting';
  return <div className="facecap">
    <div className="facecam" style={{display:live||starting?'':'none'}}>
      <video ref={video} autoPlay playsInline muted aria-label="カメラの映像" />
      <i className="faceguide" aria-hidden />
      <span className={`facecam-msg${err?' warn':''}`} role="status">
        {starting?(snapshot.message||'カメラを準備しています…'):err||'顔を枠の中に入れてください（自動で撮影します）'}
      </span>
    </div>
    {!live&&!starting&&<p className="sub" role="status" style={{margin:0}}>{snapshot.message||'写真を撮るか、カメラを再起動してください。'}</p>}
    {devices.length>1&&<label className="row" style={{gap:6}}>使用するカメラ<select className="sel" aria-label="使用するカメラ" disabled={busy} value={selectedDevice} onChange={e=>{setErr('');lastErr.current='';selectDevice(e.target.value);}}><option value="">自動選択</option>{devices.map(d=><option key={d.id} value={d.id}>{d.label}</option>)}</select></label>}
    <p className="sub" style={{textAlign:'center',margin:0}}>黒い映像が続く場合は、カメラを再起動するか他のカメラを選んでください。打刻を忘れないよう、顔なし打刻もできます。</p>
    <div className="row" style={{gap:8,justifyContent:'center'}}>
      <button type="button" className="btn" disabled={busy} onClick={()=>{setErr('');lastErr.current='';retry();}}>カメラを再起動</button>
      <label className={`btn${!live&&!starting?' primary':''}`} style={{cursor:'pointer'}}>
        {busy?busyText:'写真を撮る'}
        <input type="file" accept="image/*" capture="user" hidden disabled={busy} onClick={e=>{stop();e.currentTarget.value='';}} onChange={e=>void onFile(e.target.files?.[0])} data-testid="face-file"/>
      </label>
      {onSkip&&<button type="button" className="btn ghost" onClick={()=>{doneRef.current=true;stop();onSkip();}}>{skipLabel??'写真なしで続ける'}</button>}
    </div>
    {err&&!live&&<p className="err" role="alert" style={{textAlign:'center',margin:0}}>{err}</p>}
  </div>;
}
