'use client';
import {useState,useTransition} from 'react';
import {submitWorkdayReport,reviewWorkdayReport} from '@/app/workday-report-actions';
export function WorkdayReportForm({date,snapshot,staffId,breakMin}:{date:string;snapshot:string;staffId?:number;breakMin?:number}) {
  const [text,setText]=useState(''), [details,setDetails]=useState(''), [msg,setMsg]=useState('');
  const [pending,start]=useTransition();
  return <div className="card">
    <b>{staffId ? '超過勤務報告の確認' : '超過勤務報告書（必須）'}</b>
    <p className="sub">{staffId ? '本人の報告・実際の出退勤と休憩を照合し、確認内容を入力してください。' : '実働8時間を超えた理由を入力してください。実際に働いた時間は削りません。'}</p>
    {!staffId && <><p>確認済みの実際の休憩：{breakMin??0}分（違う場合は先に打刻修正）</p><label>作業内容<textarea className="in" style={{width:'100%',minHeight:60}} maxLength={1000} value={details} onChange={e=>setDetails(e.target.value)} /></label></>}
    <textarea className="in" style={{width:'100%',minHeight:70}} maxLength={1000} aria-label={staffId?'確認内容':'超過勤務理由'} value={text} onChange={e=>setText(e.target.value)}/>
    <button type="button" className="btn primary" disabled={pending || !text.trim() || (!staffId&&!details.trim())} onClick={()=>start(async()=>{
      try {
        const r=staffId ? await reviewWorkdayReport(staffId,date,snapshot,text):await submitWorkdayReport(date,snapshot,text,details);
        setMsg(r.ok?r.message:r.error);
      } catch {setMsg('保存できませんでした。再度確認してください。');}
    })}>{pending?'保存中…':staffId?'確認を登録':'報告書を提出'}</button>
    {msg&&<p role="status">{msg}</p>}
  </div>;
}
