// Live camera lifecycle. Camera status and frame metadata only; no image reads.
export type CameraStatus = 'idle'|'starting'|'live'|'paused'|'error';
export type CameraSnapshot = { status: CameraStatus; message:string; generation:number };
export const CAMERA_MESSAGES = {
  denied:'カメラの使用が許可されていません。ブラウザのカメラ設定・OSのカメラ許可を確認してください。',
  missing:'カメラが見つかりません。接続を確認し、利用するカメラを選び直してください。',
  busy:'カメラを開始できません。他のアプリ・タブで使用中の場合は閉じてから再試行してください。',
  stalled:'カメラ映像が届きません。別のカメラを選ぶか、他のアプリを閉じて再起動してください。',
  unavailable:'このブラウザではカメラを利用できません。画像ファイルの選択・顔なし打刻で続けられます。',
  paused:'カメラを一時停止しました。画面に戻ってから再開してください。',
  permission:'カメラの接続・使用許可を確認しています。ブラウザに許可の表示があれば「許可」を選んでください。',
  permissionTimeout:'カメラの接続・使用許可の応答がありません。ブラウザの許可表示を閉じ、再試行してください。',
  permissionPending:'前回のカメラ許可の応答を待っています。許可・拒否を選んでください。顔なし打刻もできます。',
  playback:'カメラに接続しました。映像を待っています…',
  playbackSlow:'カメラには接続済みですが映像がまだ届いていません。別のカメラの選択・再起動もできます。',
  playbackDenied:'カメラ映像の再生がブロックされました。カメラを再起動するか、別の打刻方法で続けてください。',
  wrongDevice:'選択したカメラを使用できません。別のカメラを選んでください。',
};
export function cameraErrorMessage(e:unknown){
  const name=(e as {name?:string})?.name;
  if(name==='NotAllowedError'||name==='PermissionDeniedError'||name==='SecurityError')return CAMERA_MESSAGES.denied;
  if(name==='NotFoundError'||name==='DevicesNotFoundError')return CAMERA_MESSAGES.missing;
  if(name==='NotReadableError'||name==='TrackStartError'||name==='AbortError')return CAMERA_MESSAGES.busy;
  if(name==='OverconstrainedError'||name==='ConstraintNotSatisfiedError')return CAMERA_MESSAGES.wrongDevice;
  return CAMERA_MESSAGES.stalled;
}
type Dependencies = {
  getUserMedia?: (c:MediaStreamConstraints)=>Promise<MediaStream>;
  now:()=>number;
  setInterval:(fn:()=>void,ms:number)=>ReturnType<typeof setInterval>;
  clearInterval:(id:ReturnType<typeof setInterval>)=>void;
  setTimeout:(fn:()=>void,ms:number)=>ReturnType<typeof setTimeout>;
  clearTimeout:(id:ReturnType<typeof setTimeout>)=>void;
};
const START_TIMEOUT=12000, FRAME_TIMEOUT=6500, WATCH_MS=400, SETTLE_TIMEOUT=2500;
const stopTracks=(s:MediaStream|null)=>s?.getTracks().forEach(t=>{try{t.stop();}catch{/* already ended */}});
// A pending media permission request cannot be aborted by standard browser APIs.
// Reuse it instead of launching competing permission dialogs or camera opens.
// This also handles React StrictMode effect cleanup/replay and rapid retry clicks.
type Ticket={promise:Promise<MediaStream>;owner:symbol;deviceId:string;active:boolean};
const pending=new WeakMap<object,Ticket>();

export function createCameraSession(video:HTMLVideoElement,onChange:(s:CameraSnapshot)=>void,deps?:Partial<Dependencies>){
  const devices=typeof navigator!=='undefined'?navigator.mediaDevices:undefined;
  // タイマーは必ず関数で包む。そのまま持たせて d.setTimeout() と呼ぶと、ブラウザでは
  // 「Illegal invocation」になりカメラが始まらない（Node の自動テストでは起きない）。
  const d:Dependencies={getUserMedia:devices?.getUserMedia?.bind(devices),now:()=>Date.now(),setInterval:(fn,ms)=>setInterval(fn,ms),clearInterval:id=>clearInterval(id),setTimeout:(fn,ms)=>setTimeout(fn,ms),clearTimeout:id=>clearTimeout(id),...deps};
  const brokerKey=deps?.getUserMedia??devices??video;
  let generation=0,status:CameraStatus='idle',stream:MediaStream|null=null,wanted=false,disposed=false,selectedDevice='';
  let watcher:ReturnType<typeof setInterval>|null=null,timer:ReturnType<typeof setTimeout>|null=null;
  let off:(()=>void)[]=[];
  let time=0,frames=0,progressAt=0,frameSeen=false,frameRequest:number|null=null;
  let cancelStart:(()=>void)|null=null,activeOwner:symbol|null=null;
  const publish=(s:CameraStatus,message='')=>{status=s;onChange({status:s,message,generation});};
  const cleanup=()=>{
    if(watcher!==null)d.clearInterval(watcher);watcher=null;
    if(timer!==null)d.clearTimeout(timer);timer=null;
    if(frameRequest!==null){try{video.cancelVideoFrameCallback?.(frameRequest);}catch{}frameRequest=null;}
    off.forEach(fn=>fn());off=[];
    stopTracks(stream);stream=null;
    try{video.pause();}catch{}
    try{video.srcObject=null;}catch{}
    frameSeen=false;
  };
  const invalidate=()=>{generation++;const ticket=pending.get(brokerKey);if(ticket?.owner===activeOwner)ticket.active=false;activeOwner=null;const cancel=cancelStart;cancelStart=null;cancel?.();cleanup();};
  const error=(message:string)=>{invalidate();wanted=false;if(!disposed)publish('error',message);};
  const current=(g:number)=>!disposed&&g===generation;
  const mediaReady=()=>!!stream && stream.getVideoTracks().some(t=>t.readyState==='live'&&!t.muted&&t.enabled) && !video.paused && video.readyState>=2 && video.videoWidth>0 && video.videoHeight>0;
  const usable=(g=generation)=>current(g)&&status==='live'&&frameSeen&&mediaReady()&&d.now()-progressAt<FRAME_TIMEOUT;
  // A manual shutter must not use an old frame during the watchdog grace period.
  const fresh=(g=generation)=>usable(g)&&d.now()-progressAt<1200;
  /**
   * 顔の判定など重い処理の直後は、映像が動いていても「直前の映像」の印が古くなる。
   * すぐ失敗にせず、同じ接続のまま新しい映像が届くのを少し待つ。接続が変わった・切れたら false。
   */
  const settle=(g=generation,ms=SETTLE_TIMEOUT)=>new Promise<boolean>(resolve=>{
    const until=d.now()+ms;
    const look=()=>{
      if(fresh(g))return resolve(true);
      if(!current(g)||status!=='live'||d.now()>=until)return resolve(false);
      d.setTimeout(look,50);
    };
    look();
  });
  function frameCount(){try{return video.getVideoPlaybackQuality?.().totalVideoFrames??0;}catch{return 0;}}
  const configure=()=>{
    video.muted=true;video.defaultMuted=true;video.autoplay=true;video.playsInline=true;
    video.setAttribute('playsinline','');video.setAttribute('webkit-playsinline','');
    video.setAttribute('autoplay','');video.setAttribute('muted','');
  };
  function waitPermission(g:number,existing:boolean){
    if(timer!==null)d.clearTimeout(timer);
    publish('starting',existing?CAMERA_MESSAGES.permissionPending:CAMERA_MESSAGES.permission);
    timer=d.setTimeout(()=>{if(current(g)&&status==='starting')error(CAMERA_MESSAGES.permissionTimeout)},START_TIMEOUT);
  }
  function getTicket(owner:symbol,deviceId:string){
    const old=pending.get(brokerKey);
    if(old){old.owner=owner;old.active=true;return old;}
    const request=async()=>{
      if(!ticket.active)throw {name:'AbortError'};
      if(!d.getUserMedia)throw {name:'NotFoundError'};
      const video=deviceId?{deviceId:{exact:deviceId},width:{ideal:640},height:{ideal:480}}:{facingMode:{ideal:'user'},width:{ideal:640},height:{ideal:480}};
      try{return await d.getUserMedia({video,audio:false});}
      catch(e){
        const name=(e as {name?:string})?.name;
        if(!ticket.active||deviceId||(name!=='OverconstrainedError'&&name!=='ConstraintNotSatisfiedError'))throw e;
        return d.getUserMedia({video:true,audio:false});
      }
    };
    // Defer the factory to ensure ticket is registered before any async completion.
    const ticket:Ticket={promise:Promise.resolve().then(request),owner,deviceId,active:true};
    pending.set(brokerKey,ticket);return ticket;
  }
  async function acquire(g:number,deviceId:string,owner:symbol):Promise<MediaStream|null>{
    const had=!!pending.get(brokerKey);
    const ticket=getTicket(owner,deviceId);
    waitPermission(g,had);
    let s:MediaStream;
    try{s=await ticket.promise;}
    catch(e){
      // Only current owner can clean up or fail this request.
      if(ticket.owner!==owner)return null;
      if(pending.get(brokerKey)===ticket)pending.delete(brokerKey);
      if(!current(g))return null;
      // If a different old selection failed, proceed to the explicitly chosen one.
      if(ticket.deviceId!==deviceId)return acquire(g,deviceId,owner);
      throw e;
    }
    if(ticket.owner!==owner)return null; // newer caller will claim and release
    if(pending.get(brokerKey)===ticket)pending.delete(brokerKey);
    if(!current(g)){stopTracks(s);return null;}
    if(ticket.deviceId!==deviceId){stopTracks(s);return acquire(g,deviceId,owner);}
    return s;
  }
  function attach(s:MediaStream,g:number){
    stream=s;
    if(timer!==null)d.clearTimeout(timer);timer=null;
    const tracks=s.getVideoTracks();
    if(!tracks.length){error(CAMERA_MESSAGES.missing);return;}
    for(const t of tracks){
      const ended=()=>{if(current(g))error(CAMERA_MESSAGES.stalled);};
      t.addEventListener('ended',ended);off.push(()=>t.removeEventListener('ended',ended));
    }
    configure();video.srcObject=s;time=video.currentTime;frames=frameCount();progressAt=d.now();frameSeen=false;
    publish('starting',CAMERA_MESSAGES.playback);
    let slowShown=false,idle=0,checkedAt=d.now();
    const progress=()=>{
      if(!current(g)||!mediaReady())return;
      progressAt=d.now();frameSeen=true;idle=0;
      if(status!=='live')publish('live');
    };
    const check=()=>{
      if(!current(g))return;
      const now=d.now(),decoded=frameCount(),mediaTime=video.currentTime;
      // 端末の処理が詰まって確認自体が遅れた時間は、映像が止まった時間に数えない
      idle+=Math.min(now-checkedAt,WATCH_MS*2);checkedAt=now;
      // RVFC can be implemented but not fire (occluded/Chromium scheduling).
      // Use actual decoded-frame count or advancing media time on ready, live
      // video as a secondary signal, irrespective of RVFC presence.
      if(mediaReady()&&(decoded>frames||Math.abs(mediaTime-time)>0.0001))progress();
      frames=decoded;time=mediaTime;
      if(idle>=FRAME_TIMEOUT){error(CAMERA_MESSAGES.stalled);return;}
      if(status==='starting'&&!slowShown&&now-progressAt>=2500){slowShown=true;publish('starting',CAMERA_MESSAGES.playbackSlow);}
    };
    // Install frame/ready-state monitoring BEFORE invoking play(). The
    // browser play promise can remain pending even after media begins.
    const readyEvent=()=>check();
    for(const e of ['loadeddata','canplay','playing','timeupdate','resize']){
      video.addEventListener(e,readyEvent);off.push(()=>video.removeEventListener(e,readyEvent));
    }
    if(typeof video.requestVideoFrameCallback==='function'){
      const nextFrame=()=>{
        frameRequest=null;if(!current(g))return;
        progress();if(current(g))try{frameRequest=video.requestVideoFrameCallback(nextFrame);}catch{}
      };
      try{frameRequest=video.requestVideoFrameCallback(nextFrame);}catch{}
    }
    watcher=d.setInterval(check,WATCH_MS);
    const failed=(e:unknown)=>{if(current(g)&&!usable(g))error((e as {name?:string})?.name==='NotAllowedError'?CAMERA_MESSAGES.playbackDenied:cameraErrorMessage(e));};
    try{void Promise.resolve(video.play()).then(()=>{if(current(g))check();},failed);}catch(e){failed(e);}
    check();
  }
  async function start(deviceId=selectedDevice){
    if(disposed)return;
    invalidate();wanted=true;selectedDevice=deviceId;
    const g=generation,owner=Symbol();activeOwner=owner;
    configure();
    if(!d.getUserMedia){error(CAMERA_MESSAGES.unavailable);return;}
    const cancelled=new Promise<void>(resolve=>{cancelStart=resolve;});
    const work=(async()=>{
      try {
        const s=await acquire(g,deviceId,owner);
        if(!s)return;
        if(!current(g)){stopTracks(s);return;}
        attach(s,g);
      }catch(e){if(current(g))error(cameraErrorMessage(e));}
    })();
    // The app's start operation ends on timeout/stop even if the OS prompt
    // itself can't be cancelled. The background continuation releases stale tracks.
    await Promise.race([work,cancelled]);
    if(current(g))cancelStart=null;
  }
  function pause(resumeWhenVisible=true){
    if(disposed)return;
    const resume=resumeWhenVisible&&wanted;invalidate();wanted=resume;
    publish('paused',CAMERA_MESSAGES.paused);
  }
  function resume(){if(!disposed&&wanted&&status==='paused')void start();}
  function stop(){if(disposed)return;wanted=false;invalidate();publish('idle');}
  function dispose(){if(disposed)return;disposed=true;wanted=false;invalidate();}
  return {start,pause,resume,stop,dispose,usable,fresh,settle,generation:()=>generation,status:()=>status};
}
export type CameraSession=ReturnType<typeof createCameraSession>;
