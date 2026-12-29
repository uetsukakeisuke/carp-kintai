// Live camera lifecycle. Never reads/copies image pixels; only media status/freshness.
export type CameraStatus = 'idle'|'starting'|'live'|'paused'|'error';
export type CameraSnapshot = { status: CameraStatus; message:string; generation:number };
export const CAMERA_MESSAGES = {
  denied:'カメラの使用が許可されていません。ブラウザのカメラ設定を確認するか、写真を撮る方法で続けてください。',
  missing:'カメラが見つかりません。端末のカメラ設定を確認してください。',
  busy:'カメラを開始できません。他のアプリ・タブでカメラを使用している場合は閉じ、再試行してください。',
  stalled:'カメラ映像を取得できませんでした。カメラを再起動するか、写真を撮る方法で続けてください。',
  unavailable:'このブラウザではカメラを利用できません。写真を撮る方法で続けてください。',
  paused:'カメラを一時停止しました。画面に戻ってから再開してください。',
};
export function cameraErrorMessage(e:unknown){
  const name=(e as {name?:string})?.name;
  if(name==='NotAllowedError'||name==='PermissionDeniedError'||name==='SecurityError')return CAMERA_MESSAGES.denied;
  if(name==='NotFoundError'||name==='DevicesNotFoundError')return CAMERA_MESSAGES.missing;
  if(name==='NotReadableError'||name==='TrackStartError'||name==='AbortError')return CAMERA_MESSAGES.busy;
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
const START_TIMEOUT=12000, FRAME_TIMEOUT=6500, WATCH_MS=500;
const stopTracks=(s:MediaStream|null)=>s?.getTracks().forEach(t=>t.stop());
export function createCameraSession(video:HTMLVideoElement,onChange:(s:CameraSnapshot)=>void,deps?:Partial<Dependencies>){
  const d:Dependencies={getUserMedia:typeof navigator!=='undefined'&&navigator.mediaDevices?.getUserMedia?navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices):undefined,now:Date.now,setInterval,clearInterval,setTimeout,clearTimeout,...deps};
  let generation=0,status:CameraStatus='idle',stream:MediaStream|null=null,wanted=false,disposed=false;
  let watcher:ReturnType<typeof setInterval>|null=null,timer:ReturnType<typeof setTimeout>|null=null;
  let off: (()=>void)[]=[];
  let time=0,progressAt=0,frameSeen=false,frameRequest:number|null=null;
  const publish=(s:CameraStatus,message='')=>{status=s;onChange({status:s,message,generation});};
  const cleanup=()=>{
    if(watcher!==null)d.clearInterval(watcher);watcher=null;
    if(timer!==null)d.clearTimeout(timer);timer=null;
    if(frameRequest!==null){video.cancelVideoFrameCallback?.(frameRequest);frameRequest=null;}
    off.forEach(fn=>fn());off=[];
    stopTracks(stream);stream=null;
    // Do not leave a stale preview attached while permissions/retry are pending.
    try{video.pause();}catch{/* browser may already have suspended media */}
    try{video.srcObject=null;}catch{/* legacy browser */}
    frameSeen=false;
  };
  const invalidate=()=>{generation++;cleanup();};
  const error=(message:string)=>{invalidate();wanted=false;if(!disposed)publish('error',message);};
  const current=(g:number)=>!disposed&&g===generation;
  const mediaReady=()=>!!stream && stream.getVideoTracks().some(t=>t.readyState==='live'&&!t.muted&&t.enabled) && !video.paused && video.readyState>=2 && video.videoWidth>0 && video.videoHeight>0;
  const usable=(g=generation)=>current(g)&&status==='live'&&frameSeen&&mediaReady()&&d.now()-progressAt<FRAME_TIMEOUT;
  const configure=()=>{
    video.muted=true;video.defaultMuted=true;video.autoplay=true;video.playsInline=true;
    video.setAttribute('playsinline','');video.setAttribute('webkit-playsinline','');
    video.setAttribute('autoplay','');video.setAttribute('muted','');
  };
  async function start(){
    if(disposed)return;
    invalidate();wanted=true;
    const g=generation;
    configure();publish('starting');
    if(!d.getUserMedia){error(CAMERA_MESSAGES.unavailable);return;}
    timer=d.setTimeout(()=>{if(current(g)&&status==='starting')error(CAMERA_MESSAGES.stalled)},START_TIMEOUT);
    try{
      let s:MediaStream;
      const constraints={video:{facingMode:{ideal:'user'},width:{ideal:640},height:{ideal:480}},audio:false};
      try{s=await d.getUserMedia(constraints);}
      catch(e){
        if(!current(g))return;
        const name=(e as {name?:string})?.name;
        if(name!=='OverconstrainedError'&&name!=='ConstraintNotSatisfiedError')throw e;
        s=await d.getUserMedia({video:true,audio:false});
      }
      if(!current(g)){stopTracks(s);return;}
      stream=s;
      const tracks=s.getVideoTracks();
      if(!tracks.length){error(CAMERA_MESSAGES.missing);return;}
      for(const t of tracks){
        const ended=()=>{if(current(g))error(CAMERA_MESSAGES.stalled);};
        t.addEventListener('ended',ended);off.push(()=>t.removeEventListener('ended',ended));
      }
      video.srcObject=s;configure();time=video.currentTime;progressAt=d.now();frameSeen=false;
      // A muted inline autoplay failure is never treated as a started camera.
      try{await video.play();}catch(e){if(current(g))error(cameraErrorMessage(e));return;}
      if(!current(g))return;
      const progress=()=>{
        if(!current(g)||!mediaReady())return;
        progressAt=d.now();frameSeen=true;
        if(status!=='live'){if(timer!==null)d.clearTimeout(timer);timer=null;publish('live');}
      };
      const nativeFrames=typeof video.requestVideoFrameCallback==='function';
      const check=()=>{
        if(!current(g))return;
        const now=d.now();
        // On supported browsers observe presented frames (metadata only).
        // Older versions fall back to advancing media time.
        if(!nativeFrames&&mediaReady()&&Math.abs(video.currentTime-time)>0.0001){
          time=video.currentTime;progress();
        }
        if(now-progressAt>=FRAME_TIMEOUT)error(CAMERA_MESSAGES.stalled);
      };
      if(nativeFrames){
        const nextFrame=()=>{
          frameRequest=null;if(!current(g))return;
          progress();if(current(g))frameRequest=video.requestVideoFrameCallback(nextFrame);
        };
        frameRequest=video.requestVideoFrameCallback(nextFrame);
      }
      watcher=d.setInterval(check,WATCH_MS);check();
    }catch(e){if(current(g))error(cameraErrorMessage(e));}
  }
  function pause(resumeWhenVisible=true){
    if(disposed)return;
    const resume=resumeWhenVisible&&wanted;invalidate();wanted=resume;
    publish('paused',CAMERA_MESSAGES.paused);
  }
  function resume(){if(!disposed&&wanted&&status==='paused')void start();}
  function stop(){if(disposed)return;wanted=false;invalidate();publish('idle');}
  function dispose(){if(disposed)return;disposed=true;wanted=false;invalidate();}
  return {start,pause,resume,stop,dispose,usable,generation:()=>generation,status:()=>status};
}
export type CameraSession=ReturnType<typeof createCameraSession>;
