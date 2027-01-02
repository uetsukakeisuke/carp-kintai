'use client';
import { useState,useTransition } from 'react';
import { decideReceiptAction, markReceiptSettledAction, revokeReceiptApprovalAction } from './actions';
export function Review({id,month,company,duplicate,closedAdminMonth=false,priorAdminMonth=false}:{id:number;month:string;company:boolean;duplicate?:boolean;closedAdminMonth?:boolean;priorAdminMonth?:boolean}){
 const [busy,start]=useTransition(),[reason,setReason]=useState(''),[err,setErr]=useState(''),[seen,setSeen]=useState(false),[closedChecked,setClosedChecked]=useState(false),[priorChecked,setPriorChecked]=useState(false),[approvalMemo,setApprovalMemo]=useState('');
 function act(d:'approved'|'rejected'){setErr('');start(async()=>{try{const r=await decideReceiptAction(id,d,month,reason,seen,closedAdminMonth&&closedChecked,priorAdminMonth&&!closedAdminMonth&&priorChecked,approvalMemo);if(!r.ok)setErr(r.error??'処理できませんでした')}catch{setErr('処理結果を確認してから再試行してください')}})}
 return <div style={{display:'grid',gap:8,marginTop:10}}>
  {closedAdminMonth?<><p className="err">締済みのため承認できません。実際の振込・発行済みの給与報告・経理記録に含まれていないことを確認し、未精算なら差戻して当月分として再申請してください。</p><label><input type="checkbox" checked={closedChecked} onChange={e=>setClosedChecked(e.target.checked)}/> 既存支払い・給与報告・経理記録に含まれていないことを確認しました</label></>:<>
  {duplicate&&<p className="err">同日・同額・同じ支払先の既存経費または承認済み申請あり。重複確認が必要です。</p>}
  <label><input type="checkbox" checked={seen} onChange={e=>setSeen(e.target.checked)}/> 領収書と支払方法を照合しました（{company?'会社払い・精算0円':'個人立替'})</label>
  {priorAdminMonth&&<><p className="err">実際の振込・既発行の給与報告・経理記録に含まれている場合は承認しないでください。含まれていないことを照合してから確認してください。発行済みの報告を上書きしません。</p><label><input type="checkbox" checked={priorChecked} onChange={e=>setPriorChecked(e.target.checked)}/> 実際の支払・発行済み給与報告・経理記録に含まれていないことを確認しました</label><input value={approvalMemo} onChange={e=>setApprovalMemo(e.target.value)} maxLength={300} aria-label="前月精算の照合メモ" placeholder="前月精算の照合理由・確認メモ"/></>}
  <button className="btn primary" disabled={busy||!seen||(!company&&duplicate)||(priorAdminMonth&&(!priorChecked||!approvalMemo.trim()))} onClick={()=>act('approved')}>{month}分で{company?'記録承認（精算0円）':'精算承認'}</button></>}
  <input value={reason} onChange={e=>setReason(e.target.value)} maxLength={300} placeholder="差戻し理由" aria-label="差戻し理由"/>
  <button className="btn" disabled={busy||!reason.trim()||(closedAdminMonth&&!closedChecked)} onClick={()=>act('rejected')}>差戻し</button>
  {err&&<p role="alert" className="err">{err}</p>}
 </div>;
}

export function Settle({id}:{id:number}){
 const [busy,start]=useTransition(),[checked,setChecked]=useState(false),[memo,setMemo]=useState(''),[err,setErr]=useState('');
 return <details style={{marginTop:12}}><summary>実際の支払を確認済みの場合のみ</summary>
 <label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> 銀行明細で支払済みと照合した</label>
 <input aria-label="支払照合メモ" placeholder="支払日・照合メモ（口座番号等不要）" value={memo} onChange={e=>setMemo(e.target.value)} maxLength={200} style={{display:'block',width:'100%',minHeight:44}}/>
 <button className="btn" disabled={!checked||!memo.trim()||busy} onClick={()=>start(async()=>{const r=await markReceiptSettledAction(id,memo,checked);if(!r.ok)setErr(r.error??'確認できませんでした')})}>支払確認済みにする</button>{err&&<p className="err" role="alert">{err}</p>}</details>;
}

export function Revoke({id}:{id:number}){
 const [busy,start]=useTransition(),[checked,setChecked]=useState(false),[memo,setMemo]=useState(''),[err,setErr]=useState('');
 return <details style={{marginTop:12}}><summary>未払いの立替承認を取り消す</summary>
 <label><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> まだ支払っていないことを確認した</label>
 <input aria-label="承認取消理由" placeholder="承認取消理由" value={memo} onChange={e=>setMemo(e.target.value)} maxLength={300} style={{display:'block',width:'100%',minHeight:44}}/>
 <button className="btn" disabled={!checked||!memo.trim()||busy} onClick={()=>start(async()=>{try{const r=await revokeReceiptApprovalAction(id,memo,checked);if(!r.ok)setErr(r.error??'取消できませんでした')}catch{setErr('処理結果を確認してください')}})}>立替承認を取り消す</button>{err&&<p className="err" role="alert">{err}</p>}</details>;
}
