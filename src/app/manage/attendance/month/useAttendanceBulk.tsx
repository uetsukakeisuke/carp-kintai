'use client';
import { useEffect,useMemo,useRef,useState,useTransition, type ReactNode, type MouseEvent, type HTMLAttributes } from 'react';
import { useRouter } from 'next/navigation';
import { addAttendanceBulkAction } from '@/app/actions';
import { attendancePunches, validateAttendanceBulk, MAX_BULK_ATTENDANCE, type AttendanceInput, type AttendanceTarget } from '@/lib/attendance-bulk';
import { summarizeDay } from '@/lib/calc';
import { call } from '@/lib/call';
import { useToast } from '@/components/Toast';
import type { GridDay,GridRow } from './MonthGrid';
const keyOf=(t:AttendanceTarget)=>t.staffId+'|'+t.date;
const hm=(m:number)=>Math.floor(m/60)+':'+String(m%60).padStart(2,'0');
const parse=(v:string)=>{const x=/^(\d{1,2}):(\d{2})$/.exec(v);return x&&Number(x[2])<60?Number(x[1])*60+Number(x[2]):-1;};
const initial={start:'',end:'',breakMode:'' as ''|'none'|'actual',breakStart:'',breakEnd:'',reason:'',confirmed:false};

export function useAttendanceBulk({rows,days,today,nowMinute,storeId,bulkAllowed,blocked}:{rows:GridRow[];days:GridDay[];today:string;nowMinute:number;storeId:number;bulkAllowed:boolean;blocked:string[]}){
 const router=useRouter();
 const [mode,setMode]=useState(false),[selection,setSelection]=useState<AttendanceTarget[]>([]),[error,setError]=useState('');
 const [modal,setModal]=useState(false),[preview,setPreview]=useState(false),[fields,setFields]=useState(initial);
 const [pending,startTransition]=useTransition(),[toast,toastNode]=useToast();
 const anchor=useRef<AttendanceTarget|null>(null),drag=useRef<{from:AttendanceTarget;base:AttendanceTarget[];moved:boolean}|null>(null),suppressClick=useRef(false);
 const blockedSet=useMemo(()=>new Set(blocked),[blocked]);
 const selected=(t:AttendanceTarget)=>selection.some(x=>keyOf(x)===keyOf(t));
 const eligible=(r:GridRow,d:GridDay)=>bulkAllowed&&r.home&&r.active&&d.d<today&&!blockedSet.has(r.id+'|'+d.d);
 const clear=()=>{setSelection([]);setError('');anchor.current=null;};
 const range=(from:AttendanceTarget,to:AttendanceTarget,base:AttendanceTarget[])=>{
  const a=rows.findIndex(r=>r.id===from.staffId),b=rows.findIndex(r=>r.id===to.staffId),c=days.findIndex(d=>d.d===from.date),d=days.findIndex(d=>d.d===to.date);
  if([a,b,c,d].some(x=>x<0))return;
  const out:AttendanceTarget[]=[];
  for(let i=Math.min(a,b);i<=Math.max(a,b);i++)for(let j=Math.min(c,d);j<=Math.max(c,d);j++){
   if(!eligible(rows[i],days[j])){setError('範囲に登録対象外の実績があります。今回の範囲は選択していません。'+(base.length?`前の${base.length}件の選択は維持しています。`:'選択は0件です。'));setSelection(base);return;}
   out.push({staffId:rows[i].id,date:days[j].d});
  }
  const merged=[...new Map([...base,...out].map(t=>[keyOf(t),t])).values()];
  if(merged.length>MAX_BULK_ATTENDANCE){setError('一度に選べるのは100件までです。');return;}
  setError('');setSelection(merged);
 };
 const click=(e:MouseEvent,t:AttendanceTarget)=>{
  if(suppressClick.current){suppressClick.current=false;return;}
  if(e.shiftKey&&anchor.current){range(anchor.current,t,selection);return;}
  setError('');
  if(!selected(t)&&selection.length>=MAX_BULK_ATTENDANCE){setError('一度に選べるのは100件までです。');return;}
  setSelection(s=>s.some(x=>keyOf(x)===keyOf(t))?s.filter(x=>keyOf(x)!==keyOf(t)):[...s,t]);anchor.current=t;
 };
 useEffect(()=>{const end=()=>{if(drag.current?.moved){suppressClick.current=true;setTimeout(()=>{suppressClick.current=false;},100);}drag.current=null;};window.addEventListener('mouseup',end);return()=>window.removeEventListener('mouseup',end);},[]);
 useEffect(()=>{
  const escape=(e:KeyboardEvent)=>{if(e.key!=='Escape'||pending)return;if(modal){setModal(false);setError('');return;}if(mode){setSelection([]);setError('');setMode(false);anchor.current=null;drag.current=null;}};
  window.addEventListener('keydown',escape);return()=>window.removeEventListener('keydown',escape);
 },[mode,modal,pending]);
 const cellProps=(r:GridRow,d:GridDay):HTMLAttributes<HTMLTableCellElement>=>{
  const t={staffId:r.id,date:d.d},ok=eligible(r,d);
  return {
   onMouseDown:e=>{if(e.button===0&&ok&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey){suppressClick.current=false;drag.current={from:t,base:selection,moved:false};e.preventDefault();}},
   onMouseEnter:e=>{if(e.buttons===1&&drag.current&&keyOf(drag.current.from)!==keyOf(t)){drag.current.moved=true;setMode(true);range(drag.current.from,t,drag.current.base);anchor.current=drag.current.from;}},
   onDragStart:e=>{if(ok)e.preventDefault();},
   onClickCapture:e=>{
    if(suppressClick.current){e.preventDefault();e.stopPropagation();suppressClick.current=false;return;}
    if(mode||e.shiftKey||e.ctrlKey||e.metaKey){
     e.preventDefault();e.stopPropagation();
     if(!ok){setError('この日は登録対象外です。通常の個別編集で確認してください。');return;}
     setMode(true);click(e,t);
    }
   },
  };
 };
 const button=(r:GridRow,d:GridDay,content:ReactNode)=>{
  const t={staffId:r.id,date:d.d},ok=eligible(r,d),picked=selected(t);
  return <button type="button" className={`amg-in bulk-att-cell${picked?' picked':''}`} aria-label={`${r.name} ${d.n}日 ${ok?'選択':'登録対象外'}`} aria-pressed={picked} disabled={!ok||pending}>
   {content}{ok&&<span className="bulk-att-mark">{picked?'✓':'＋'}</span>}</button>;
 };
 const draft:AttendanceInput={start:parse(fields.start),end:parse(fields.end),breakMode:fields.breakMode as AttendanceInput['breakMode'],breakStart:parse(fields.breakStart),breakEnd:parse(fields.breakEnd),reason:fields.reason,confirmed:fields.confirmed};
 const valid=!!fields.breakMode&&!!validateAttendanceBulk(storeId,selection,{...draft,confirmed:true},{date:today,minute:nowMinute});
 const update=(patch:Partial<typeof fields>)=>{setFields(f=>({...f,...patch,confirmed:false}));setPreview(false);setError('');};
 const save=()=>{if(!valid||!preview||!fields.confirmed||pending)return;startTransition(async()=>{
  const r=await call(()=>addAttendanceBulkAction(storeId,selection,draft));if(!r.ok){setError(r.error);return;}
  toast(r.message??'勤怠実績を登録しました');setModal(false);setPreview(false);setMode(false);clear();router.refresh();
 });};
 const names=new Map(rows.map(r=>[r.id,r.name]));
 const controls=<>
  <div className="bulk-att-intro">
   {!bulkAllowed?<span className="sub">一括登録は給与明細未登録の当月の過去日だけです。</span>:<>
    <button type="button" className="btn bulk-att-touch" disabled={pending} aria-pressed={mode} onClick={()=>{clear();setMode(!mode);}}>{mode?'タップ選択を終了':'タップで日付を選択'}</button>
    <span className="sub">空白・予定だけの過去日をドラッグして範囲選択。そのまま一括入力できます。</span>
   </>}
  </div>
  {mode&&<div className="bulk-shift-controls bulk-att-floating">
   <b aria-live="polite">{selection.length}件選択</b><button type="button" className="btn" disabled={!selection.length||pending} onClick={clear}>選択解除</button>
   <button type="button" className="btn primary" disabled={selection.length<2||pending} onClick={()=>{setFields(initial);setPreview(false);setError('');setModal(true);}}>まとめて入力</button>
   <button type="button" className="btn" disabled={pending} onClick={()=>{clear();setMode(false);}}>一括操作を終了</button>
   <p className="sub">空白セルをクリック、Shift範囲選択、ドラッグで選択。Escで解除。</p>
   {!!selection.length&&<p className="sub bulk-att-list">選択対象：{selection.map(t=>`${names.get(t.staffId)} ${t.date.slice(5)}`).join('、')}</p>}
   {error&&!modal&&<p className="err" role="alert">{error}</p>}
  </div>}
 </>;
 const editor=modal&&<div className="scrim" onClick={e=>{if(!pending&&e.target===e.currentTarget)setModal(false);}}><div className="modal bulk-att-modal" role="dialog" aria-modal="true" aria-labelledby="bulkAttTitle">
  <h3 id="bulkAttTitle">{selection.length}件の勤怠実績を一括登録</h3><p className="meta">実際に勤務が完了した日だけ登録できます。予定から自動で打刻しません。</p>
  <div className="bulk-att-list sub">{selection.map(t=><div key={keyOf(t)}>{names.get(t.staffId)}・{t.date}</div>)}</div>
  <div className="formgrid">
   <label htmlFor="att-start">出勤（HH:MM）</label><input id="att-start" className="in" placeholder="09:00" value={fields.start} disabled={pending} onChange={e=>update({start:e.target.value})}/>
   <label htmlFor="att-end">退勤（翌日25:00等も可）</label><input id="att-end" className="in" placeholder="17:00" value={fields.end} disabled={pending} onChange={e=>update({end:e.target.value})}/>
   <label htmlFor="att-break">実際の休憩</label><select id="att-break" className="sel" value={fields.breakMode} disabled={pending} onChange={e=>update({breakMode:e.target.value as typeof fields.breakMode})}><option value="">選択してください</option><option value="actual">実際の開始・終了を入力</option><option value="none">休憩なしを確認済み</option></select>
   {fields.breakMode==='actual'&&<><label htmlFor="att-bs">休憩開始</label><input id="att-bs" className="in" placeholder="12:00" value={fields.breakStart} disabled={pending} onChange={e=>update({breakStart:e.target.value})}/><label htmlFor="att-be">休憩終了</label><input id="att-be" className="in" placeholder="13:00" value={fields.breakEnd} disabled={pending} onChange={e=>update({breakEnd:e.target.value})}/></>}
   <label htmlFor="att-reason">登録理由（必須）</label><input id="att-reason" className="in" maxLength={200} value={fields.reason} disabled={pending} onChange={e=>update({reason:e.target.value})}/>
  </div>
  <p className="sub">休憩時間が不明な場合や複数回の休憩は、個別修正で確認してください。</p>
  {preview&&valid&&<><div className="hopebox ok">登録予定：出勤 {hm(draft.start)}／退勤 {hm(draft.end)}／休憩 {draft.breakMode==='actual'?draft.breakEnd-draft.breakStart:0}分。<br/>実働 {(summarizeDay(attendancePunches(selection[0].date,draft)!,{date:selection[0].date,isPast:true}).workMin/60).toFixed(2)}時間 × {selection.length}件。</div>
   <label className="row"><input type="checkbox" checked={fields.confirmed} disabled={pending} onChange={e=>setFields(f=>({...f,confirmed:e.target.checked}))}/>全対象者の勤務実績・休憩・日付が事実と相違ないことを確認しました。</label></>}
  {error&&<p className="err" role="alert">{error}</p>}
  <div className="actions"><button type="button" className="btn" disabled={pending} onClick={()=>setModal(false)}>キャンセル</button>{!preview?<button type="button" className="btn primary" disabled={!valid||pending} onClick={()=>setPreview(true)}>入力内容を確認</button>:<button type="button" className="btn primary" disabled={!fields.confirmed||pending||!valid} onClick={save}>{pending?'登録中…':`${selection.length}件を登録する`}</button>}</div>
 </div></div>;
 return {mode,controls,button,editor,toastNode,cellProps,reset:()=>{clear();setMode(false);}};
}
