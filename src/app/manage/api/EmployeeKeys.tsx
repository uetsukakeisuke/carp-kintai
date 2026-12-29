'use client';
import {useState,useTransition} from 'react';
import {useRouter} from 'next/navigation';
import {issueEmployeeAction,revokeEmployeeAction} from './employee-actions';
import type {EmployeeKeyList,Provider} from '@/lib/employee-ai-api';
import {ActionButton} from '@/components/ActionButton';
const names={company_claude:'社用Claude',private_muse:'私用Muse'};
export function EmployeeKeys({staff,keys,ready,providers}:{staff:{id:number,name:string}[],keys:EmployeeKeyList[],ready:boolean,providers:Provider[]}){
 const [id,setId]=useState('');
 const [provider,setProvider]=useState<Provider>('company_claude');
 const [pin,setPin]=useState('');
 const [confirmed,setConfirmed]=useState(false);
 const [key,setKey]=useState('');
 const [err,setErr]=useState('');
 const [pending,start]=useTransition();
 const router=useRouter();
 const dt=(date:Date|null)=>date?new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',dateStyle:'short',timeStyle:'short'}).format(new Date(date)):'—';
 return <section className="card" style={{marginBottom:14}}>
  <b>AI連携：本人の勤怠限定（14日間）</b>
  <p className="sub">既存の全スタッフ向けAPIキーとは別です。対象社員の勤務・休憩・公開シフトのみ読めます。給与・写真・他のスタッフ・書き換えは不可。1時間60回まで。</p>
  {!ready?<p className="banner warn">準備中です。安全確認とDB設定が完了するまで発行・閲覧はできません。</p>:key?
   <div><p className="sub"><b>この1回だけ表示。チャット・メール・共有ノートに貼らないでください。</b>承認済みの接続先の安全な資格情報入力欄に直接登録してください。</p>
    <input className="in" type="password" readOnly value={key} aria-label="今回のAPIキー" autoComplete="off" />
    <button type="button" className="btn" onClick={()=>navigator.clipboard.writeText(key).catch(()=>setErr('コピーできません'))}>コピー</button>
    <button type="button" className="btn" onClick={()=>{setKey('');setConfirmed(false);router.refresh();}}>閉じる</button>
   </div>:
   <div className="api-new">
    <label className="field">本人<select className="in" value={id} onChange={e=>{setId(e.target.value);setConfirmed(false)}}><option value="">選択</option>{staff.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    <label className="field">接続先<select className="in" value={provider} onChange={e=>{setProvider(e.target.value as Provider);setConfirmed(false)}}>{Object.entries(names).map(([p,n])=><option key={p} value={p} disabled={!providers.includes(p as Provider)}>{n}{providers.includes(p as Provider)?'':'（未確認）'}</option>)}</select></label>
    <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> 本人確認・会社承認・接続先のデータ設定と秘密の保存先を確認済み</label>
    <label className="field">管理者PIN<input className="in" type="password" value={pin} inputMode="numeric" maxLength={4} autoComplete="off" onChange={e=>setPin(e.target.value)}/></label>
    <button className="btn primary" disabled={pending||!id||!confirmed||pin.length!==4||!providers.includes(provider)} onClick={()=>start(async()=>{setErr('');try{const r=await issueEmployeeAction(Number(id),provider,pin,confirmed);if(r.ok)setKey(r.key);else setErr(r.error);}catch{setErr('発行できませんでした');}finally{setPin('');}})}>本人限定キーを発行（以前の同じ接続先キーは失効）</button>
   </div>}
   {err&&<p className="bad-t">{err}</p>}
   <p className="sub"><code>GET /api/v1/me/attendance?date=YYYY-MM-DD</code>　Authorization: Bearer ckme_…</p>
   <div className="grid-wrap"><table className="tbl stack dense"><thead><tr><th>対象</th><th>接続先</th><th>期限</th><th>最後の利用</th><th>取得回数</th><th>操作</th></tr></thead><tbody>
    {keys.map(k=><tr key={k.id}><td>{k.staff_name}</td><td>{names[k.provider]} {k.prefix}…</td><td>{dt(k.expires_at)} {k.revoked_at?'（失効済）':''}</td><td>{dt(k.last_used_at)}</td><td>{k.read_count}</td><td>{!k.revoked_at&&<ActionButton className="btn ghost bad-t" confirmText="この本人限定キーを失効しますか？" action={()=>revokeEmployeeAction(k.id)}>失効</ActionButton>}</td></tr>)}
   </tbody></table></div>
 </section>;
}
