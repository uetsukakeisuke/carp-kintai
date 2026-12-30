import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createCameraSession,CAMERA_MESSAGES,type CameraSnapshot} from './camera-session';
class MockTrack extends EventTarget {readyState='live';enabled=true;muted=false;stop=vi.fn(()=>{this.readyState='ended';});}
function fakeStream(){
 const track=new MockTrack();
 const stream={getTracks:()=>[track],getVideoTracks:()=>[track]} as unknown as MediaStream;
 return {track,stream};
}
function fakeVideo(){
 const v={addEventListener:vi.fn(),removeEventListener:vi.fn(),muted:false,defaultMuted:false,autoplay:false,playsInline:false,srcObject:null as MediaStream|null,currentTime:0,videoWidth:640,videoHeight:480,readyState:2,paused:true,setAttribute:vi.fn(),pause:vi.fn(),play:vi.fn()};
 v.pause.mockImplementation(()=>{v.paused=true;});
 v.play.mockImplementation(async()=>{v.paused=false;});
 return v;
}
type Video=ReturnType<typeof fakeVideo>;
const node=(v:Video)=>v as unknown as HTMLVideoElement;
const tick=async(ms=500)=>{await vi.advanceTimersByTimeAsync(ms);};
describe('カメラ起動・復帰・安全な照合',()=>{
 beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(1000);});
 afterEach(()=>vi.useRealTimers());
 it('iOS向け inline/mute/autoplay、実フレーム進行前は照合不可',async()=>{
   const v=fakeVideo(),{stream,track}=fakeStream(),states:CameraSnapshot[]=[];
   const s=createCameraSession(node(v),x=>states.push(x),{getUserMedia:vi.fn(async()=>stream)});
   await s.start();
   expect(v).toMatchObject({muted:true,defaultMuted:true,autoplay:true,playsInline:true,srcObject:stream});
   expect(v.setAttribute).toHaveBeenCalledWith('webkit-playsinline','');
   expect(s.status()).toBe('starting');expect(s.usable()).toBe(false);
   v.currentTime=.5;await tick();
   expect(s.status()).toBe('live');expect(s.usable()).toBe(true);
   s.dispose();expect(track.stop).toHaveBeenCalled();expect(v.srcObject).toBeNull();expect(s.usable()).toBe(false);
 });
 it('play拒否を成功とみなさず、再起動すると復帰',async()=>{
   const v=fakeVideo(),a=fakeStream(),b=fakeStream(), states:CameraSnapshot[]=[];
   v.play.mockRejectedValueOnce({name:'NotAllowedError'});
   const gum=vi.fn().mockResolvedValueOnce(a.stream).mockResolvedValueOnce(b.stream);
   const s=createCameraSession(node(v),x=>states.push(x),{getUserMedia:gum});
   await s.start();expect(s.status()).toBe('error');expect(a.track.stop).toHaveBeenCalled();
   expect(states.at(-1)?.message).toBe(CAMERA_MESSAGES.playbackDenied);
   await s.start();v.currentTime=1;await tick();expect(s.usable()).toBe(true);s.dispose();
 });
 it('readyState=0の黒画面を無限待機せず解放',async()=>{
   const v=fakeVideo(),a=fakeStream();v.readyState=0;
   const s=createCameraSession(node(v),()=>{},{getUserMedia:async()=>a.stream});
   await s.start();await tick(7000);
   expect(s.status()).toBe('error');expect(a.track.stop).toHaveBeenCalled();expect(s.usable()).toBe(false);
   s.dispose();
 });
 it('再生が止まった後は照合不可、時間制限でエラー',async()=>{
   const v=fakeVideo(),a=fakeStream();
   const s=createCameraSession(node(v),()=>{},{getUserMedia:async()=>a.stream});
   await s.start();v.currentTime=.5;await tick();expect(s.usable()).toBe(true);
   a.track.muted=true;expect(s.usable()).toBe(false);
   await tick(7000);expect(s.status()).toBe('error');s.dispose();
 });
 it('画面非表示・復帰で古いストリームを解放、世代の異なる照合を拒否',async()=>{
   const v=fakeVideo(),a=fakeStream(),b=fakeStream();
   const s=createCameraSession(node(v),()=>{},{getUserMedia:vi.fn().mockResolvedValueOnce(a.stream).mockResolvedValueOnce(b.stream)});
   await s.start();v.currentTime=.5;await tick();
   const g=s.generation();s.pause(true);expect(a.track.stop).toHaveBeenCalled();expect(s.usable(g)).toBe(false);
   s.resume();await tick(0);v.currentTime=1;await tick();
   expect(s.usable()).toBe(true);expect(s.usable(g)).toBe(false);s.dispose();
 });
 it('ファイルカメラを選ぶストップ後に画面復帰しても勝手に再開しない',async()=>{
   const v=fakeVideo(),a=fakeStream(),gum=vi.fn(async()=>a.stream);
   const s=createCameraSession(node(v),()=>{},{getUserMedia:gum});
   await s.start();s.stop();s.pause(true);s.resume();await tick(0);
   expect(gum).toHaveBeenCalledTimes(1);expect(a.track.stop).toHaveBeenCalled();s.dispose();
 });
 it('許可待ちタイムアウト後に古い要求が解決してもカメラを解放する',async()=>{
   const v=fakeVideo(),a=fakeStream();let resolve!:(s:MediaStream)=>void;
   const s=createCameraSession(node(v),()=>{},{getUserMedia:()=>new Promise(r=>{resolve=r;})});
   const pending=s.start();await tick(12001);
   expect(s.status()).toBe('error');await pending;resolve(a.stream);await tick(0);
   expect(a.track.stop).toHaveBeenCalled();expect(v.srcObject).toBeNull();s.dispose();
 });
 it('制約不適合だけを軽い設定で再試行',async()=>{
   const v=fakeVideo(),a=fakeStream();const getUserMedia=vi.fn().mockRejectedValueOnce({name:'OverconstrainedError'}).mockResolvedValueOnce(a.stream);
   const s=createCameraSession(node(v),()=>{},{getUserMedia});
   await s.start();expect(getUserMedia).toHaveBeenCalledTimes(2);
   expect(getUserMedia).toHaveBeenLastCalledWith({video:true,audio:false});s.dispose();
 });
 it('ブラウザのタイマー（this が window 以外だと例外）でもカメラが始まる',async()=>{
   const names=['setTimeout','clearTimeout','setInterval','clearInterval'] as const;
   for(const n of names){
     const real=globalThis[n] as unknown as (...a:unknown[])=>unknown;
     vi.stubGlobal(n,function(this:unknown,...a:unknown[]){if(this!==undefined&&this!==globalThis)throw new TypeError('Illegal invocation');return real(...a);});
   }
   try{
     const v=fakeVideo(),{stream}=fakeStream();
     const s=createCameraSession(node(v),()=>{},{getUserMedia:async()=>stream});
     await s.start();expect(s.status()).toBe('starting');
     v.currentTime=.5;await tick();expect(s.status()).toBe('live');s.dispose();
   }finally{vi.unstubAllGlobals();}
 });
 it('重い処理で映像の印が古くなっても、次の映像が来れば同じ接続のまま続けられる',async()=>{
   const v=fakeVideo(),a=fakeStream();
   const s=createCameraSession(node(v),()=>{},{getUserMedia:async()=>a.stream});
   await s.start();v.currentTime=1;await tick();const g=s.generation();
   vi.setSystemTime(Date.now()+9000); // 9秒間、処理が詰まった
   expect(s.fresh(g)).toBe(false);
   const ok=s.settle(g);v.currentTime=2;await tick(600);
   expect(await ok).toBe(true);expect(s.status()).toBe('live');s.dispose();
 });
 it('接続し直した後は、前の接続での照合を続けない',async()=>{
   const v=fakeVideo(),a=fakeStream(),b=fakeStream();
   const s=createCameraSession(node(v),()=>{},{getUserMedia:vi.fn().mockResolvedValueOnce(a.stream).mockResolvedValue(b.stream)});
   await s.start();v.currentTime=1;await tick();const g=s.generation();
   await s.start();v.currentTime=2;await tick();
   expect(await s.settle(g)).toBe(false);expect(await s.settle()).toBe(true);s.dispose();
 });
 it('許可拒否では自動で再要求しない',async()=>{
   const v=fakeVideo(),getUserMedia=vi.fn().mockRejectedValue({name:'NotAllowedError'});
   const s=createCameraSession(node(v),()=>{},{getUserMedia});
   await s.start();s.pause(true);s.resume();await tick(0);
   expect(getUserMedia).toHaveBeenCalledTimes(1);s.dispose();
 });
 it('トラック終了を即検出する',async()=>{
   const v=fakeVideo(),a=fakeStream();
   const s=createCameraSession(node(v),()=>{},{getUserMedia:async()=>a.stream});
   await s.start();v.currentTime=1;await tick();a.track.dispatchEvent(new Event('ended'));
   expect(s.status()).toBe('error');expect(s.usable()).toBe(false);s.dispose();
 });
 it('RVFCが存在しても来ないChromium系では進行する映像の代替メタデータを使う',async()=>{
   const v=fakeVideo(),a=fakeStream(), callbacks=new Map<number,()=>void>();let seq=0;
   Object.assign(v,{requestVideoFrameCallback:vi.fn((cb:()=>void)=>{callbacks.set(++seq,cb);return seq;}),cancelVideoFrameCallback:vi.fn((id:number)=>callbacks.delete(id))});
   const s=createCameraSession(node(v),()=>{},{getUserMedia:async()=>a.stream});
   await s.start();v.currentTime=1;await tick();expect(s.usable()).toBe(true);
   callbacks.get(1)?.();expect(s.usable()).toBe(true);
   await tick(7000);expect(s.status()).toBe('error');expect(s.usable()).toBe(false);s.dispose();
 });
 it('play()が未解決でも実際のフレーム進行を監視し復旧する（旧コードでは永遠に準備中）',async()=>{
   const v=fakeVideo(),a=fakeStream();v.play.mockImplementation(()=>{v.paused=false;return new Promise(()=>{});});
   const states:CameraSnapshot[]=[];
   const s=createCameraSession(node(v),x=>states.push(x),{getUserMedia:async()=>a.stream});
   await s.start();expect(states.at(-1)?.message).toBe(CAMERA_MESSAGES.playback);
   expect(s.usable()).toBe(false);v.currentTime=.5;await tick();expect(s.usable()).toBe(true);s.dispose();
 });
 it('play()未解決かつ真の黒画面では段階表示後に必ず解放する',async()=>{
   const v=fakeVideo(),a=fakeStream(),states:CameraSnapshot[]=[];v.readyState=0;
   v.play.mockImplementation(()=>new Promise(()=>{}));
   const s=createCameraSession(node(v),x=>states.push(x),{getUserMedia:async()=>a.stream});
   await s.start();await tick(3000);expect(states.at(-1)?.message).toBe(CAMERA_MESSAGES.playbackSlow);
   await tick(4000);expect(s.status()).toBe('error');expect(a.track.stop).toHaveBeenCalled();s.dispose();
 });
 it('再起動ボタン連打でOS許可要求を多重発行しない',async()=>{
   const v=fakeVideo(),a=fakeStream();let resolve!:(s:MediaStream)=>void;
   const gum=vi.fn(()=>new Promise<MediaStream>(r=>resolve=r));
   const s=createCameraSession(node(v),()=>{},{getUserMedia:gum});
   const first=s.start(),second=s.start(),third=s.start();await tick(0);
   expect(gum).toHaveBeenCalledTimes(1);
   resolve(a.stream);await Promise.all([first,second,third]);v.currentTime=1;await tick();
   expect(s.usable()).toBe(true);expect(a.track.stop).not.toHaveBeenCalled();s.dispose();
 });
 it('StrictMode effectの破棄・再作成時も、未解決のカメラ許可を引き継ぐ',async()=>{
   const v=fakeVideo(),a=fakeStream();let resolve!:(s:MediaStream)=>void;
   const gum=vi.fn(()=>new Promise<MediaStream>(r=>resolve=r));
   const first=createCameraSession(node(v),()=>{},{getUserMedia:gum});const p=first.start();
   await tick(0);first.dispose();await p;
   const second=createCameraSession(node(v),()=>{},{getUserMedia:gum});const q=second.start();
   await tick(0);expect(gum).toHaveBeenCalledTimes(1);
   resolve(a.stream);await q;v.currentTime=1;await tick();
   expect(second.usable()).toBe(true);expect(a.track.stop).not.toHaveBeenCalled();second.dispose();
 });
 it('選んだ別のカメラへ切替時、古い許可待ち終了を待ってから接続し旧カメラを解放',async()=>{
   const v=fakeVideo(),a=fakeStream(),b=fakeStream();let resolve!:(s:MediaStream)=>void;
   const gum=vi.fn().mockImplementationOnce(()=>new Promise<MediaStream>(r=>resolve=r)).mockResolvedValueOnce(b.stream);
   const s=createCameraSession(node(v),()=>{},{getUserMedia:gum});const p=s.start();await tick(0);
   const q=s.start('real-camera');await tick(0);expect(gum).toHaveBeenCalledTimes(1);
   resolve(a.stream);await Promise.all([p,q]);
   expect(a.track.stop).toHaveBeenCalled();expect(gum).toHaveBeenCalledTimes(2);
   expect(gum.mock.calls[1][0]).toMatchObject({video:{deviceId:{exact:'real-camera'}}});
   v.currentTime=1;await tick();expect(s.usable()).toBe(true);s.dispose();
 });
 it('停止後に制約エラーが返っても新たなカメラ許可要求を出さない',async()=>{
   const v=fakeVideo();let reject!:(e:unknown)=>void;
   const gum=vi.fn(()=>new Promise<MediaStream>((_,r)=>reject=r));
   const s=createCameraSession(node(v),()=>{},{getUserMedia:gum});
   const p=s.start();await tick(0);s.stop();await p;
   reject({name:'OverconstrainedError'});await tick(0);
   expect(gum).toHaveBeenCalledTimes(1);s.dispose();
 });
 it('顔なし打刻等で停止したら許可待ちstartは即終了し、後着ストリームも破棄',async()=>{
   const v=fakeVideo(),a=fakeStream();let resolve!:(s:MediaStream)=>void;
   const s=createCameraSession(node(v),()=>{},{getUserMedia:()=>new Promise<MediaStream>(r=>resolve=r)});
   const p=s.start();await tick(0);s.stop();await p;expect(s.status()).toBe('idle');
   resolve(a.stream);await tick(0);expect(a.track.stop).toHaveBeenCalled();expect(v.srcObject).toBeNull();s.dispose();
 });
});
