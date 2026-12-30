'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { PAYMENT_METHOD_LABELS } from '@/lib/staff-expenses';
import { CATEGORIES, TRAVEL_KINDS } from '@/lib/expenses';
import { shrinkImage } from '@/lib/shrink-image';
import { submitReceiptAction } from './actions';
export function ReceiptForm({today}:{today:string}){
 const [busy,start]=useTransition(),[file,setFile]=useState<File|null>(null),[preview,setPreview]=useState(''),[error,setError]=useState(''),[success,setSuccess]=useState(''),[kind,setKind]=useState('');
 const [values,setValues]=useState({date:today,payee:'',amount:''});
 const [paymentMethod,setPaymentMethod]=useState('');
 const [cardHint,setCardHint]=useState(false),[cardChecked,setCardChecked]=useState(false);
 const [readStatus,setReadStatus]=useState(''),[reading,setReading]=useState(false),[autoFields,setAutoFields]=useState<string[]>([]),[confirmed,setConfirmed]=useState(false);
 const edited=useRef(new Set<'date'|'payee'|'amount'>()),autofill=useRef(new Set<'date'|'payee'|'amount'>()),ocr=useRef<AbortController|null>(null);
 const change=(field:'date'|'payee'|'amount',value:string)=>{edited.current.add(field);setValues(v=>({...v,[field]:value}));setConfirmed(false)};
 useEffect(()=>()=>ocr.current?.abort(),[]);
 const stopOcr=()=>{ocr.current?.abort();ocr.current=null;setReading(false);setReadStatus('読み取りを中止しました。手入力できます。')};
 const startOcr=async(img:File)=>{
  const job=new AbortController();ocr.current=job;setReading(true);setReadStatus('領収書を読み取っています…');
  const timer=setTimeout(()=>{if(ocr.current===job){stopOcr();setReadStatus('読み取りに時間がかかっています。手入力するか撮り直してください。')}},45000);
  try{const {recognizeReceipt}=await import('@/lib/receipt-ocr-browser');const r=await recognizeReceipt(img,today,job.signal,msg=>{if(ocr.current===job&&!job.signal.aborted)setReadStatus(msg)});
   if(ocr.current!==job||job.signal.aborted)return;
   const patch:Partial<typeof values>={};const labels:string[]=[];
   if(r.date&&!edited.current.has('date')){patch.date=r.date;labels.push('日付');autofill.current.add('date')}
   if(r.payee&&!edited.current.has('payee')){patch.payee=r.payee;labels.push('支払先');autofill.current.add('payee')}
   if(r.amount!==undefined&&!edited.current.has('amount')){patch.amount=String(r.amount);labels.push('金額');autofill.current.add('amount')}
   setValues(v=>({...v,...patch}));setAutoFields(labels);setConfirmed(false);setCardHint(!!r.cardPaymentHint);setCardChecked(false);
   setReadStatus((labels.length?labels.join('・')+'の候補を入力しました。原本と照合してください。':'自動入力できる新しい候補がありません。')+(r.warnings.length?' '+r.warnings.join('。')+'。':''));
  }catch{if(ocr.current===job&&!job.signal.aborted)setReadStatus('画像から文字を読み取れませんでした。手入力できます。')}finally{clearTimeout(timer);if(ocr.current===job){ocr.current=null;setReading(false)}}
 };
 const [preparing,setPreparing]=useState(false),[claimType,setClaimType]=useState<'expense'|'travel'>('expense'),[travelKind,setTravelKind]=useState('');
 const route=['鉄道','新幹線','飛行機','バス','タクシー'].includes(travelKind);
 const camera=useRef<HTMLInputElement>(null),gallery=useRef<HTMLInputElement>(null),previewSeq=useRef(0);
 const field:React.CSSProperties={display:'block',width:'100%',minHeight:44,border:'1px solid var(--line)',borderRadius:8,padding:'8px',fontSize:16,background:'var(--surface)',boxSizing:'border-box'};
 const form=useRef<HTMLFormElement>(null);
 const choose=async(f:File|undefined)=>{
  if(!f)return;
  const seq=++previewSeq.current;
  ocr.current?.abort();ocr.current=null;setReading(false);setReadStatus('');setAutoFields([]);setConfirmed(false);setCardHint(false);setCardChecked(false);
  const clear:Partial<typeof values>={};for(const k of autofill.current)if(!edited.current.has(k))clear[k]=k==='date'?today:'';autofill.current.clear();setValues(v=>({...v,...clear}));
  setError('');setFile(null);setPreview('');
  setPreparing(true);
  try{const img=f.size<=4000000&&['image/jpeg','image/png','image/webp'].includes(f.type)?f:await shrinkImage(f,2400,.9);
   if(!img||img.size>4000000){setError('画像を読み取れません。JPEG/PNG形式・4MB以内で撮り直してください');return;}
   setFile(img);const rdr=new FileReader();rdr.onload=()=>{if(previewSeq.current===seq)setPreview(String(rdr.result))};rdr.readAsDataURL(img);void startOcr(img);
  }catch{setError('画像を読み取れませんでした')}finally{setPreparing(false)}
 };
 return <form ref={form} className="card" style={{padding:16}} onSubmit={e=>{
  e.preventDefault();if(!file||!form.current){setError('領収書の画像を添付してください');return;}
  if(reading){setError('読み取り完了までお待ちいただくか、読み取りを中止してください');return;}
  if(autoFields.length&&!confirmed){setError('自動入力した内容を領収書と照合してください');return;}
  if(cardHint&&!cardChecked){setError('カード決済の候補があります。個人立替か法人カード・会社払いか確認してください');return;}
  const fd=new FormData(form.current);fd.set('receipt',file);setError('');setSuccess('');
  start(async()=>{try{const r=await submitReceiptAction(fd);if(!r.ok){setError(r.error??'申請できませんでした');return;}form.current?.reset();previewSeq.current++;setFile(null);setPreview('');setKind('');setPaymentMethod('');setTravelKind('');setValues({date:today,payee:'',amount:''});edited.current.clear();autofill.current.clear();setAutoFields([]);setConfirmed(false);setReadStatus('');setCardHint(false);setCardChecked(false);setSuccess('申請しました。管理者の承認待ちです。')}catch{setError('申請できませんでした。履歴を確認してから再試行してください')}});
 }}>
  <p className="sub">毎月末日23:59（日本時間）までの提出は当月分、翌月1日0:00以降は翌月分になります。領収書の日付と提出月は別です。</p>
  <h2 style={{margin:'0 0 10px',fontSize:17}}>新しい申請</h2>
  <div role="group" aria-label="申請区分" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:14}}>
   <button type="button" aria-pressed={claimType==='expense'} className={'btn '+(claimType==='expense'?'primary':'')} disabled={busy} onClick={()=>{setClaimType('expense');setTravelKind('')}} style={{minHeight:48}}>経費</button>
   <button type="button" aria-pressed={claimType==='travel'} className={'btn '+(claimType==='travel'?'primary':'')} disabled={busy} onClick={()=>setClaimType('travel')} style={{minHeight:48}}>旅費・交通費</button>
  </div>
  <input type="hidden" name="claim_type" value={claimType}/>
  <label style={{display:'block',fontWeight:600}}>{claimType==='travel'?'領収書・利用明細の写真':'領収書の写真'}</label>
  <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,margin:'6px 0'}}>
   <input ref={camera} aria-label="カメラで領収書を撮影" type="file" accept="image/*" capture="environment" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value='';void choose(f)}} disabled={busy||preparing}/>
   <input ref={gallery} aria-label="領収書の画像を選ぶ" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/*" hidden onChange={e=>{const f=e.target.files?.[0];e.target.value='';void choose(f)}} disabled={busy||preparing}/>
   <button type="button" className="btn" disabled={busy||preparing} onClick={()=>camera.current?.click()} style={{minHeight:44}}>写真を撮る</button>
   <button type="button" className="btn" disabled={busy||preparing} onClick={()=>gallery.current?.click()} style={{minHeight:44}}>画像を選ぶ</button>
  </div>
  {claimType==='travel'&&<p className="sub">きっぷの領収書、ICカード利用履歴、宿泊の領収書などの画像を添付。別の支払いは分けて申請してください（同じ領収書の再利用は不可）。</p>}
  {preparing&&<p className="sub">画像を準備中…</p>}
  {readStatus&&<div role="status" aria-live="polite" style={{padding:10,borderRadius:8,background:'var(--surface)',border:'1px solid var(--line)',margin:'8px 0',fontSize:13}}>{readStatus}{reading&&<button type="button" className="btn" onClick={stopOcr} style={{display:'block',marginTop:8}}>読み取りを中止して手入力</button>}</div>}
  <p className="sub" style={{margin:'6px 0'}}>撮った画像から候補を自動入力します。文字認識は端末内で行い、画像を外部AIサービスに送ることはありません。手入力した項目は変更しません。</p>
  <input type="hidden" name="ocr_used" value={autoFields.length?'1':'0'}/>
  {preview&&<details style={{border:'1px solid var(--line)',borderRadius:8,padding:10,margin:'8px 0'}}><summary style={{cursor:'pointer',fontWeight:600}}>画像添付済み・内容を確認</summary><img src={preview} alt="申請する領収書" style={{maxWidth:'100%',maxHeight:210,objectFit:'contain',display:'block',margin:'8px auto'}}/><p className="sub">原本を保管し、金額・日付が読めることを確認してください。</p></details>}
  <div style={{display:'grid',gap:10,marginTop:12}}>
   <label>{claimType==='travel'?'利用日・領収書の日付':'領収書の日付'}<input type="date" name="receipt_date" value={values.date} onChange={e=>change('date',e.target.value)} max={today} required style={field}/></label>
   {claimType==='travel'&&<>
    <input type="hidden" name="category" value="旅費交通費"/>
    <label>区分<select name="travel_kind" value={travelKind} onChange={e=>setTravelKind(e.target.value)} required style={field}><option value="" disabled>交通手段・宿泊などを選択</option>{TRAVEL_KINDS.map(c=><option key={c}>{c}</option>)}</select></label>
    {route?<div key="route" style={{display:'grid',gap:8}}>
     <label>出発地<input name="travel_from" maxLength={40} required placeholder="例：京都駅" style={field}/></label>
     <label>到着地<input name="travel_to" maxLength={40} required placeholder="例：新大阪駅" style={field}/></label>
     <label>片道・往復<select name="travel_direction" required defaultValue="" style={field}><option value="" disabled>選択してください</option><option>片道</option><option>往復</option></select></label>
    </div>:travelKind&&<label key="detail">{travelKind==='宿泊'?'宿泊先・宿泊日数':'利用場所・明細'}<input name="travel_detail" required maxLength={70} placeholder={travelKind==='宿泊'?'例：大阪市内ホテル 1泊':'例：客先近くの駐車場'} style={field}/></label>}
   </>}
   <label>{claimType==='travel'?'鉄道会社・ホテル等の支払先':'店名・支払先'}<input name="payee" value={values.payee} onChange={e=>change('payee',e.target.value)} required maxLength={100} placeholder={claimType==='travel'?'例：JR西日本':'例：文具店'} style={field}/></label>
   <label>{claimType==='travel'?'実際に支払った合計（税込・円）':'金額（税込・円）'}<input name="amount" value={values.amount} onChange={e=>change('amount',e.target.value)} type="number" inputMode="numeric" min="1" max="99999999" step="1" required placeholder="例：1200" style={field}/></label>
   {claimType==='travel'?<p className="sub" style={{margin:0}}>往復・複数泊でも領収書に記載された実額を入れてください。通勤手当や日当とは別の業務上の実費です。</p>:<label>科目<select name="category" required defaultValue="" style={field}><option value="" disabled>選択してください</option>{CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></label>}
   <label>{claimType==='travel'?'出張・移動の目的':'利用目的'}<input name="purpose" required maxLength={claimType==='travel'?65:200} placeholder={claimType==='travel'?'例：客先での打ち合わせ':'例：会社用の掃除用品'} style={field}/></label>
   <fieldset style={{margin:0,border:'1px solid var(--line)',borderRadius:10,padding:10}}><legend>支払方法（必須）</legend>
    <label style={{display:'block',padding:'8px 0'}}><input type="radio" name="payment_kind" value="personal" required checked={kind==='personal'} onChange={()=>{setKind('personal');setPaymentMethod('');setCardChecked(false)}}/> 個人で立替（給与と同時に精算）</label>
    <label style={{display:'block',padding:'8px 0'}}><input type="radio" name="payment_kind" value="company" required checked={kind==='company'} onChange={()=>{setKind('company');setPaymentMethod('');setCardChecked(false)}}/> 法人カード・会社払い（精算なし）</label>
    {kind&&<label style={{display:'block'}}>実際の決済手段<select name="payment_method" value={paymentMethod} onChange={e=>{setPaymentMethod(e.target.value);setCardChecked(false)}} required style={field}><option value="">選択してください</option>{(kind==='personal'?['cash','personal_card','personal_other'] as const:['company_card','company_other'] as const).map(m=><option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}</select></label>}
    {kind==='company'&&<p className="sub">領収書のみ記録。あなたへの振込額は0円です。</p>}
   </fieldset>
   <input type="hidden" name="card_hint" value={cardHint?'1':'0'}/>
   {cardHint&&<label style={{display:'block',padding:12,border:'1px solid var(--line)',borderRadius:8}}><b>カード決済の可能性があります。</b><br/>カード決済でも個人カードと法人カードは区別が必要です。<br/><input type="checkbox" name="card_checked" value="yes" required checked={cardChecked} onChange={e=>setCardChecked(e.target.checked)}/> 原本・支払明細を確認し、正しい支払方法を選択しました</label>}
   {autoFields.length>0&&<label style={{display:'block',padding:'12px 10px',border:'1px solid var(--line)',borderRadius:8}}><input type="checkbox" name="ocr_confirmed" value="yes" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> 領収書画像と日付・支払先・金額を照合しました（自動入力は候補です）</label>}
   <button type="submit" className="btn primary" disabled={busy||preparing||reading||!file||!kind||!paymentMethod||(autoFields.length>0&&!confirmed)||(cardHint&&!cardChecked)} style={{width:'100%',minHeight:48}}>{busy?'申請中…':'申請する'}</button>
  </div>
  {error&&<p role="alert" className="err">{error}</p>}{success&&<p role="status" className="ok-t">{success}</p>}
 </form>;
}
