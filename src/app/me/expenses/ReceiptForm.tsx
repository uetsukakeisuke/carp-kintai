'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { adminReceiptPayMonth, PAYMENT_METHOD_LABELS } from '@/lib/staff-expenses';
import { CATEGORIES, TRAVEL_KINDS } from '@/lib/expenses';
import { shrinkImage } from '@/lib/shrink-image';
import { BULK_LIMITS, importReceiptFiles } from '@/lib/receipt-bulk-import';
import { submitAdminReceiptAction, submitReceiptAction } from './actions';
export function ReceiptForm({today,managementPayDay}:{today:string;managementPayDay?:number}){
 const [busy,start]=useTransition(),[file,setFile]=useState<File|null>(null),[preview,setPreview]=useState(''),[error,setError]=useState(''),[success,setSuccess]=useState(''),[kind,setKind]=useState('');
 const [values,setValues]=useState({date:today,payee:'',amount:''});
 const targetMonth=managementPayDay===undefined?today.slice(0,7):adminReceiptPayMonth(values.date,today,managementPayDay);
 const [paymentMethod,setPaymentMethod]=useState('');
 const [cardHint,setCardHint]=useState(false),[cardChecked,setCardChecked]=useState(false);
 const [rotation,setRotation]=useState(0);
 const [readStatus,setReadStatus]=useState(''),[reading,setReading]=useState(false),[autoFields,setAutoFields]=useState<string[]>([]),[confirmed,setConfirmed]=useState(false);
 const edited=useRef(new Set<'date'|'payee'|'amount'>()),autofill=useRef(new Set<'date'|'payee'|'amount'>()),ocr=useRef<AbortController|null>(null);
 const change=(field:'date'|'payee'|'amount',value:string)=>{edited.current.add(field);setValues(v=>({...v,[field]:value}));setConfirmed(false)};
 useEffect(()=>()=>ocr.current?.abort(),[]);
 const stopOcr=()=>{ocr.current?.abort();ocr.current=null;setReading(false);setReadStatus('読み取りを中止しました。手入力できます。')};
 const startOcr=async(img:File,angle?:number)=>{
  const job=new AbortController();ocr.current=job;setReading(true);setReadStatus('領収書を読み取っています…');
  const timer=setTimeout(()=>{if(ocr.current===job){stopOcr();setReadStatus('読み取りに時間がかかっています。手入力するか撮り直してください。')}},120000);
  try{const {recognizeReceipt}=await import('@/lib/receipt-ocr-browser');const r=await recognizeReceipt(img,today,job.signal,msg=>{if(ocr.current===job&&!job.signal.aborted)setReadStatus(msg)},angle);
   if(ocr.current!==job||job.signal.aborted)return;
   const patch:Partial<typeof values>={};const labels:string[]=[];
   if(r.date&&!edited.current.has('date')){patch.date=r.date;labels.push('日付');autofill.current.add('date')}
   if(r.payee&&!edited.current.has('payee')){patch.payee=r.payee;labels.push('支払先');autofill.current.add('payee')}
   if(r.amount!==undefined&&!edited.current.has('amount')){patch.amount=String(r.amount);labels.push('金額');autofill.current.add('amount')}
   setValues(v=>({...v,...patch}));if(r.rotation!==undefined)setRotation(r.rotation);setAutoFields(labels);setConfirmed(false);setCardHint(v=>v||!!r.cardPaymentHint);setCardChecked(false);
   setReadStatus((labels.length?labels.join('・')+'の候補を入力しました。原本と照合してください。':'自動入力できる新しい候補がありません。')+(r.warnings.length?' '+r.warnings.join('。')+'。':''));
  }catch{if(ocr.current===job&&!job.signal.aborted)setReadStatus('画像から文字を読み取れませんでした。手入力できます。')}finally{clearTimeout(timer);if(ocr.current===job){ocr.current=null;setReading(false)}}
 };
 const [preparing,setPreparing]=useState(false),[claimType,setClaimType]=useState<'expense'|'travel'>('expense'),[travelKind,setTravelKind]=useState('');
 const route=['鉄道','新幹線','飛行機','バス','タクシー'].includes(travelKind);
 const camera=useRef<HTMLInputElement>(null),gallery=useRef<HTMLInputElement>(null),zipPicker=useRef<HTMLInputElement>(null),previewSeq=useRef(0);
 const [queue,setQueue]=useState<File[]>([]),[active,setActive]=useState<File|null>(null),[importing,setImporting]=useState(false),[importWarnings,setImportWarnings]=useState<string[]>([]),[submitted,setSubmitted]=useState(0);
 const importLock=useRef(false),queueInfo=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(active&&submitted>0)queueInfo.current?.scrollIntoView({block:'start',behavior:'auto'});},[active,submitted]);
 useEffect(()=>{
  if(!active&&!queue.length)return;
  const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='未申請の領収書があります。'};
  window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);
 },[active,queue.length]);
 const field:React.CSSProperties={display:'block',width:'100%',minHeight:44,border:'1px solid var(--line)',borderRadius:8,padding:'8px',fontSize:16,background:'var(--surface)',boxSizing:'border-box'};
 const form=useRef<HTMLFormElement>(null);
 const choose=async(f:File|undefined)=>{
  if(!f)return;
  const seq=++previewSeq.current;
  ocr.current?.abort();ocr.current=null;setReading(false);setReadStatus('');setAutoFields([]);setConfirmed(false);setCardHint(false);setCardChecked(false);
  const clear:Partial<typeof values>={};for(const k of autofill.current)if(!edited.current.has(k))clear[k]=k==='date'?today:'';autofill.current.clear();setValues(v=>({...v,...clear}));
  setError('');setFile(null);setPreview('');setRotation(0);setActive(f);
  setPreparing(true);
  try{const img=f.size<=4000000&&['image/jpeg','image/png','image/webp'].includes(f.type)?f:await shrinkImage(f,2400,.9);
   if(!img||img.size>4000000){setError('画像を読み取れません。JPEG/PNG形式・4MB以内で撮り直してください');return;}
   if(previewSeq.current!==seq)return;setFile(img);const rdr=new FileReader();rdr.onload=()=>{if(previewSeq.current===seq)setPreview(String(rdr.result))};rdr.readAsDataURL(img);void startOcr(img);
  }catch{setError('画像を読み取れませんでした')}finally{setPreparing(false)}
 };
 const reread=(angle?:number)=>{
  if(!file||busy||reading||preparing||importing)return;
  const cleared:Partial<typeof values>={};for(const k of autofill.current)if(!edited.current.has(k))cleared[k]=k==='date'?today:'';
  autofill.current.clear();setValues(v=>({...v,...cleared}));setAutoFields([]);setConfirmed(false);setCardChecked(false);
  if(angle!==undefined)setRotation(angle);void startOcr(file,angle);
 };
 const resetReceipt=()=>{
  ocr.current?.abort();ocr.current=null;previewSeq.current++;
  setReading(false);setReadStatus('');setFile(null);setPreview('');setRotation(0);setActive(null);setKind('');setPaymentMethod('');setTravelKind('');setClaimType('expense');
  form.current?.reset();setValues({date:today,payee:'',amount:''});edited.current.clear();autofill.current.clear();setAutoFields([]);setConfirmed(false);setCardHint(false);setCardChecked(false);setError('');
 };
 const nextReceipt=()=>{
  const [next,...rest]=queue;resetReceipt();setQueue(rest);if(next)void choose(next);
 };
 const addFiles=async(inputs:File[])=>{
  if(!inputs.length||importLock.current||busy||preparing)return;
  importLock.current=true;setImporting(true);setImportWarnings([]);setError('');
  try{
   const result=await importReceiptFiles(inputs,BULK_LIMITS.count-queue.length-(active?1:0),BULK_LIMITS.totalBytes-queue.reduce((sum,f)=>sum+f.size,active?.size??0));
   setImportWarnings(result.warnings);
   if(!result.files.length){setError('取り込める画像がありません。JPEG・PNG・WebPなどを選んでください。');return;}
   if(active){setQueue(q=>[...q,...result.files]);}else{const [first,...rest]=result.files;setQueue(rest);void choose(first);}
  }catch(e){setError(e instanceof Error?e.message:'取り込みできませんでした。画像またはZIPを確認してください。')}finally{importLock.current=false;setImporting(false);}
 };
 const blockInput=busy||preparing||importing;
 return <form ref={form} className="card" style={{padding:16}} onSubmit={e=>{
  e.preventDefault();if(importLock.current||importing||busy)return;if(!file||!form.current){setError('領収書の画像を添付してください');return;}
  if(reading){setError('読み取り完了までお待ちいただくか、読み取りを中止してください');return;}
  if(autoFields.length&&!confirmed){setError('自動入力した内容を領収書と照合してください');return;}
  if(cardHint&&!cardChecked){setError('カード決済の候補があります。個人立替か法人カード・会社払いか確認してください');return;}
  const fd=new FormData(form.current);fd.set('receipt',file);if(managementPayDay!==undefined)fd.set('expense_target_month',targetMonth);setError('');setSuccess('');
  start(async()=>{try{const r=await (managementPayDay===undefined?submitReceiptAction(fd):submitAdminReceiptAction(fd));if(!r.ok){setError(r.error??'申請できませんでした');return;}setSubmitted(n=>n+1);setSuccess(queue.length?'1件申請しました。次の領収書を確認してください。':'申請しました。管理者の承認待ちです。');nextReceipt()}catch{setError('申請できませんでした。履歴を確認してから再試行してください')}});
 }}>
  {managementPayDay===undefined?<p className="sub">毎月末日23:59（日本時間）までの提出は当月分、翌月1日0:00以降は翌月分になります。領収書の日付と提出月は別です。</p>:<p className="sub">管理者本人の経費・旅費交通費は、支給日までの前月領収書を前月精算にできます。旅費は下の「旅費・交通費」を選び、利用日・区間・実際の支払額を入力してください。実際の提出日はそのまま記録します。締済みの月は当月扱いです。</p>}
  <h2 style={{margin:'0 0 10px',fontSize:17}}>新しい申請</h2>
  <div role="group" aria-label="申請区分" style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:14}}>
   <button type="button" aria-pressed={claimType==='expense'} className={'btn '+(claimType==='expense'?'primary':'')} disabled={busy} onClick={()=>{setClaimType('expense');setTravelKind('')}} style={{minHeight:48}}>経費</button>
   <button type="button" aria-pressed={claimType==='travel'} className={'btn '+(claimType==='travel'?'primary':'')} disabled={busy} onClick={()=>setClaimType('travel')} style={{minHeight:48}}>旅費・交通費</button>
  </div>
  <input type="hidden" name="claim_type" value={claimType}/>
  <label style={{display:'block',fontWeight:600}}>{claimType==='travel'?'領収書・利用明細の写真':'領収書の写真'}</label>
  <div onDragOver={e=>{if(!blockInput)e.preventDefault()}} onDrop={e=>{e.preventDefault();if(!blockInput)void addFiles(Array.from(e.dataTransfer.files))}} onPaste={e=>{const fs=Array.from(e.clipboardData.files);if(fs.length){e.preventDefault();if(!blockInput)void addFiles(fs)}}} tabIndex={0} aria-label="画像・ZIP取り込みエリア" style={{border:'1px dashed var(--line)',borderRadius:8,padding:10,margin:'6px 0'}}>
   <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(120px,1fr))',gap:8}}>
    <input ref={camera} aria-label="カメラで領収書を撮影" type="file" accept="image/*" capture="environment" hidden onChange={e=>{const fs=Array.from(e.target.files??[]);e.target.value='';void addFiles(fs)}} disabled={blockInput}/>
    <input ref={gallery} aria-label="領収書の画像をまとめて選ぶ" type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/*" hidden onChange={e=>{const fs=Array.from(e.target.files??[]);e.target.value='';void addFiles(fs)}} disabled={blockInput}/>
    <input ref={zipPicker} aria-label="領収書のZIPを選ぶ" type="file" multiple accept=".zip,application/zip,application/x-zip-compressed" hidden onChange={e=>{const fs=Array.from(e.target.files??[]);e.target.value='';void addFiles(fs)}} disabled={blockInput}/>
    <button type="button" className="btn" disabled={blockInput} onClick={()=>camera.current?.click()} style={{minHeight:44}}>写真を撮る</button>
    <button type="button" className="btn" disabled={blockInput} onClick={()=>gallery.current?.click()} style={{minHeight:44}}>画像をまとめて選ぶ</button>
    <button type="button" className="btn" disabled={blockInput} onClick={()=>zipPicker.current?.click()} style={{minHeight:44}}>ZIPを取り込む</button>
   </div>
   <p className="sub" style={{margin:'8px 0 0'}}>複数選択・ドラッグ＆ドロップ・画像の貼り付けに対応。最大60枚（ZIPは1つ20MBまで）。1枚ずつ読み取り、確認・申請します。</p>
  </div>
  {importing&&<p role="status" className="sub">領収書画像を取り込み中…</p>}
  {importWarnings.length>0&&<details open className="sub"><summary>取込対象外 {importWarnings.length}件</summary><ul>{importWarnings.map((w,i)=><li key={i}>{w}</li>)}</ul></details>}
  {(active||queue.length>0||submitted>0)&&<div ref={queueInfo} role="status" style={{padding:12,border:'1px solid var(--line)',borderRadius:8,margin:'8px 0'}}>
   <b>今回の申請済 {submitted}件 ／ 未申請 {queue.length+(active?1:0)}件</b>
   {active&&<div style={{overflowWrap:'anywhere',marginTop:6}}>確認中：{active.name}</div>}
   {queue.length>0&&<details><summary>次の領収書 {queue.length}枚</summary><ol>{queue.map((f,i)=><li key={i} style={{overflowWrap:'anywhere'}}>{f.name}</li>)}</ol></details>}
   {active&&<button type="button" className="btn" disabled={busy||importing||preparing} style={{marginTop:8}} onClick={()=>{if(window.confirm('この領収書は申請せず取り込み一覧から外しますか？'))nextReceipt()}}>この画像を外す</button>}
   <p className="sub">未申請画像はこの画面内だけに保持されます。全件申請するまでページを閉じないでください。</p>
  </div>}
  {claimType==='travel'&&<p className="sub">きっぷの領収書、ICカード利用履歴、宿泊の領収書などの画像を添付。別の支払いは分けて申請してください（同じ領収書の再利用は不可）。</p>}
  {preparing&&<p className="sub">画像を準備中…</p>}
  {readStatus&&<div role="status" aria-live="polite" style={{padding:10,borderRadius:8,background:'var(--surface)',border:'1px solid var(--line)',margin:'8px 0',fontSize:13}}>{readStatus}{reading&&<button type="button" className="btn" onClick={stopOcr} style={{display:'block',marginTop:8}}>読み取りを中止して手入力</button>}</div>}
  <p className="sub" style={{margin:'6px 0'}}>撮った画像から候補を自動入力します。文字認識は端末内で行い、画像を外部AIサービスに送ることはありません。手入力した項目は変更しません。</p>
  <input type="hidden" name="ocr_used" value={autoFields.length?'1':'0'}/>
  {preview&&<details open style={{border:'1px solid var(--line)',borderRadius:8,padding:10,margin:'8px 0'}}><summary style={{cursor:'pointer',fontWeight:600}}>画像添付済み・内容を確認</summary><div style={{height:250,overflow:'hidden',display:'grid',placeItems:'center'}}><img src={preview} alt="申請する領収書" style={{maxWidth:rotation%180?230:'100%',maxHeight:rotation%180?300:240,objectFit:'contain',transform:`rotate(${rotation}deg)`,display:'block'}}/></div><div style={{display:'flex',flexWrap:'wrap',gap:6}}><button type="button" className="btn" disabled={busy||reading||preparing||importing} onClick={()=>reread((rotation+270)%360)}>左90°で再読取</button><button type="button" className="btn" disabled={busy||reading||preparing||importing} onClick={()=>reread((rotation+90)%360)}>右90°で再読取</button><button type="button" className="btn" disabled={busy||reading||preparing||importing} onClick={()=>reread()}>自動で再読取</button></div><p className="sub">原本を保管し、金額・日付が読めることを確認してください。</p></details>}
  <div style={{display:'grid',gap:10,marginTop:12}}>
   <label>{claimType==='travel'?'利用日・領収書の日付':'領収書の日付'}<input type="date" name="receipt_date" value={values.date} onChange={e=>change('date',e.target.value)} max={today} required style={field}/></label>
   {managementPayDay!==undefined&&<p className="card" role="status" style={{margin:0,padding:10}}><b>精算対象：{targetMonth}分</b>{targetMonth!==today.slice(0,7)&&'（管理者の前月精算）'}</p>}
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
   <button type="submit" className="btn primary" disabled={busy||preparing||importing||reading||!file||!kind||!paymentMethod||(autoFields.length>0&&!confirmed)||(cardHint&&!cardChecked)} style={{width:'100%',minHeight:48}}>{busy?'申請中…':queue.length?'この領収書を申請・次へ':'申請する'}</button>
  </div>
  {error&&<p role="alert" className="err">{error}</p>}{success&&<p role="status" className="ok-t">{success}</p>}
 </form>;
}


