import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {createCameraSession,CAMERA_MESSAGES,type CameraSnapshot} from './camera-session';
class MockTrack extends EventTarget {readyState='live';enabled=true;muted=false;stop=vi.fn(()=>{this.readyState='ended';});}
function fakeStream(){
 const track=new MockTrack();
 const stream={getTracks:()=>[track],getVideoTracks:()=>[track]} as unknown as MediaStream;
 return {track,stream};
}
function fakeVideo(){
 const v={muted:false,defaultMuted:false,autoplay:false,playsInline:false,srcObject:null as MediaStream|null,currentTime:0,videoWidth:640,videoHeight:480,readyState:2,paused:true,setAttribute:vi.fn(),pause:vi.fn(),play:vi.fn()};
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
   expect(states.at(-1)?.message).toBe(CAMERA_MESSAGES.denied);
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
   expect(s.status()).toBe('error');resolve(a.stream);await pending;
   expect(a.track.stop).toHaveBeenCalled();expect(v.srcObject).toBeNull();s.dispose();
 });
 it('制約不適合だけを軽い設定で再試行',async()=>{
   const v=fakeVideo(),a=fakeStream();const getUserMedia=vi.fn().mockRejectedValueOnce({name:'OverconstrainedError'}).mockResolvedValueOnce(a.stream);
   const s=createCameraSession(node(v),()=>{},{getUserMedia});
   await s.start();expect(getUserMedia).toHaveBeenCalledTimes(2);
   expect(getUserMedia).toHaveBeenLastCalledWith({video:true,audio:false});s.dispose();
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
 it('対応ブラウザでは動画フレーム通知でのみ開始・停止を判断',async()=>{
   const v=fakeVideo(),a=fakeStream(), callbacks=new Map<number,()=>void>();let seq=0;
   Object.assign(v,{requestVideoFrameCallback:vi.fn((cb:()=>void)=>{callbacks.set(++seq,cb);return seq;}),cancelVideoFrameCallback:vi.fn((id:number)=>callbacks.delete(id))});
   const s=createCameraSession(node(v),()=>{},{getUserMedia:async()=>a.stream});
   await s.start();v.currentTime=1;await tick();expect(s.usable()).toBe(false);
   callbacks.get(1)?.();expect(s.usable()).toBe(true);
   await tick(7000);expect(s.status()).toBe('error');expect(s.usable()).toBe(false);s.dispose();
 });
});
