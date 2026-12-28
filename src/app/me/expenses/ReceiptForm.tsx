'use client';
import { useRef, useState, useTransition } from 'react';
import { CATEGORIES } from '@/lib/expenses';
import { shrinkImage } from '@/lib/shrink-image';
import { submitReceiptAction } from './actions';
export function ReceiptForm({today}:{today:string}){
 const [busy,start]=useTransition(),[file,setFile]=useState<File|null>(null),[preview,setPreview]=useState(''),[error,setError]=useState(''),[success,setSuccess]=useState(''),[kind,setKind]=useState('');
 const [preparing,setPreparing]=useState(false);
 const form=useRef<HTMLFormElement>(null);
 const choose=async(f:File|undefined)=>{
  setError('');setFile(null);setPreview('');
  if(!f)return;
  setPreparing(true);
  try{const img=f.size<=4000000&&['image/jpeg','image/png','image/webp'].includes(f.type)?f:await shrinkImage(f,2400,.9);
   if(!img||img.size>4000000){setError('画像を読み取れません。JPEG/PNG形式・4MB以内で撮り直してください');return;}
   setFile(img);const rdr=new FileReader();rdr.onload=()=>setPreview(String(rdr.result));rdr.readAsDataURL(img);
  }catch{setError('画像を読み取れませんでした')}finally{setPreparing(false)}
 };
 return <form ref={form} className="card" style={{padding:16}} onSubmit={e=>{
  e.preventDefault();if(!file||!form.current){setError('領収書の画像を添付してください');return;}
  const fd=new FormData(form.current);fd.set('receipt',file);setError('');setSuccess('');
  start(async()=>{try{const r=await submitReceiptAction(fd);if(!r.ok){setError(r.error??'申請できませんでした');return;}form.current?.reset();setFile(null);setPreview('');setKind('');setSuccess('領収書を申請しました。管理者の承認待ちです。')}catch{setError('申請できませんでした。履歴を確認してから再試行してください')}});
 }}>
  <h2 style={{margin:'0 0 12px',fontSize:17}}>領収書を申請</h2>
  <label style={{display:'block'}}>領収書の写真<input aria-label="領収書の写真" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/*" capture="environment" onChange={e=>void choose(e.target.files?.[0])} disabled={busy||preparing} style={{display:'block',width:'100%',margin:'6px 0'}} /></label>
  {preparing&&<p className="sub">画像を準備中…</p>}
  {file&&file.size>0&&<p className="sub">領収書の原本は保管し、写真の金額・日付が読めることを確認してください。</p>}
  {preview&&<img src={preview} alt="申請する領収書" style={{maxWidth:'100%',maxHeight:210,objectFit:'contain',display:'block',margin:'8px auto'}}/>}
  <div style={{display:'grid',gap:10,marginTop:12}}>
   <label>領収書の日付<input type="date" name="receipt_date" defaultValue={today} max={today} required style={{display:'block',width:'100%',minHeight:44,border:'1px solid var(--line)',borderRadius:8,padding:'8px',fontSize:16,background:'var(--surface)'}}/></label>
   <label>店名・支払先<input name="payee" required maxLength={100} placeholder="例：文具店" style={{display:'block',width:'100%',minHeight:44,border:'1px solid var(--line)',borderRadius:8,padding:'8px',fontSize:16,background:'var(--surface)'}}/></label>
   <label>金額（税込・円）<input name="amount" type="number" inputMode="numeric" min="1" max="99999999" step="1" required placeholder="例：1200" style={{display:'block',width:'100%',minHeight:44,border:'1px solid var(--line)',borderRadius:8,padding:'8px',fontSize:16,background:'var(--surface)'}}/></label>
   <label>科目<select name="category" required defaultValue="" style={{display:'block',width:'100%',minHeight:44,border:'1px solid var(--line)',borderRadius:8,padding:'8px',fontSize:16,background:'var(--surface)'}}><option value="" disabled>選択してください</option>{CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></label>
   <label>利用目的<input name="purpose" required maxLength={200} placeholder="例：会社用の掃除用品" style={{display:'block',width:'100%',minHeight:44,border:'1px solid var(--line)',borderRadius:8,padding:'8px',fontSize:16,background:'var(--surface)'}}/></label>
   <fieldset style={{margin:0,border:'1px solid var(--line)',borderRadius:10,padding:10}}><legend>支払方法（必須）</legend>
    <label style={{display:'block',padding:'8px 0'}}><input type="radio" name="payment_kind" value="personal" required checked={kind==='personal'} onChange={()=>setKind('personal')}/> 個人で立替（給与と同時に精算）</label>
    <label style={{display:'block',padding:'8px 0'}}><input type="radio" name="payment_kind" value="company" required checked={kind==='company'} onChange={()=>setKind('company')}/> 法人カード・会社払い（精算なし）</label>
    {kind==='company'&&<p className="sub">領収書のみ記録。あなたへの振込額は0円です。</p>}
   </fieldset>
   <button type="submit" className="btn primary" disabled={busy||preparing||!file||!kind} style={{width:'100%',minHeight:48}}>{busy?'申請中…':'申請する'}</button>
  </div>
  {error&&<p role="alert" className="err">{error}</p>}{success&&<p role="status" className="ok-t">{success}</p>}
 </form>;
}
