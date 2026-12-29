'use client';
import {useEffect,useRef,useState,type RefObject} from 'react';
import {createCameraSession,type CameraSession,type CameraSnapshot} from './camera-session';

export function useCameraSession(video:RefObject<HTMLVideoElement|null>,onInterrupted?:()=>void){
  const ref=useRef<CameraSession|null>(null);
  const cb=useRef(onInterrupted);cb.current=onInterrupted;
  const [devices,setDevices]=useState<{id:string;label:string}[]>([]);
  const [selectedDevice,setSelectedDevice]=useState('');
  const deviceRef=useRef('');
  const [snapshot,setSnapshot]=useState<CameraSnapshot>({status:'starting',message:'',generation:0});
  useEffect(()=>{
    const el=video.current;
    if(!el)return;
    let wasLive=false,active=true;
    const enumerate=async()=>{
      try{
        const found=await navigator.mediaDevices?.enumerateDevices?.();
        if(!active||!found)return;
        setDevices(found.filter(d=>d.kind==='videoinput'&&!!d.deviceId).map((d,i)=>({id:d.deviceId,label:d.label||`カメラ ${i+1}`})));
      }catch{/* device list is optional */}
    };
    const deviceChange=()=>void enumerate();
    navigator.mediaDevices?.addEventListener?.('devicechange',deviceChange);
    void enumerate();
    const session=createCameraSession(el,s=>{
      // Any loss of live camera invalidates existing matches.
      if((s.status!=='live'&&wasLive)||s.status==='error')cb.current?.();
      wasLive=s.status==='live';setSnapshot(s);
      if(s.status==='live'||s.status==='error'||(s.status==='starting'&&s.message.startsWith('カメラに接続')))void enumerate();
    });
    ref.current=session;
    const visibility=()=>{if(document.visibilityState==='visible')session.resume();else session.pause(true);};
    const hide=()=>session.pause(true),show=()=>session.resume();
    let rotateTimer:ReturnType<typeof setTimeout>|undefined;
    const rotate=()=>{
      if(rotateTimer!==undefined)clearTimeout(rotateTimer);
      rotateTimer=setTimeout(()=>{
        if(document.visibilityState==='visible'&&session.status()==='live'&&!session.usable())void session.start();
      },1400);
    };
    window.addEventListener('orientationchange',rotate);
    document.addEventListener('visibilitychange',visibility);
    window.addEventListener('pagehide',hide);window.addEventListener('pageshow',show);
    // Rotation normally updates dimensions without reopening the camera. The
    // media watchdog catches stalled tracks; retry remains a user action.
    void session.start(deviceRef.current);if(document.visibilityState==='hidden')session.pause(true);
    return()=>{active=false;navigator.mediaDevices?.removeEventListener?.('devicechange',deviceChange);session.dispose();if(ref.current===session)ref.current=null;document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',show);window.removeEventListener('orientationchange',rotate);if(rotateTimer!==undefined)clearTimeout(rotateTimer);};
  },[video]);
  const selectDevice=(id:string)=>{deviceRef.current=id;setSelectedDevice(id);void ref.current?.start(id);};
  return {snapshot,ref,devices,selectedDevice,selectDevice,retry:()=>{void ref.current?.start(deviceRef.current);},stop:()=>ref.current?.stop()};
}
