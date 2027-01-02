import { requireAdmin } from '@/lib/auth';
import { adminClaims, approvedClaims, claimsReady } from '@/lib/staff-expenses-data';
import { claimSummary,allowedPayMonth,PAYMENT_METHOD_LABELS } from '@/lib/staff-expenses';
import { jstParts,yen } from '@/lib/time';
import { isYm } from '@/lib/expenses';
import { sql } from '@/lib/db';
import Link from '@/components/IntentLink';
import { Review, Settle, Revoke } from './Review';
export const dynamic='force-dynamic';
export default async function StaffExpenses({searchParams}:{searchParams:Promise<{ym?:string}>}){
 const u=await requireAdmin();
 const today=jstParts().date,cur=today.slice(0,7),sp=await searchParams,ym=isYm(sp.ym)?sp.ym:cur;
 if(!await claimsReady())return <div className="card">スタッフ経費精算は準備中です。</div>;
 const [rows,approved,[s]]=await Promise.all([adminClaims(ym),approvedClaims(ym),sql<{pay_day:number}[]>`select pay_day from settings where id=1`]);
 const sum=claimSummary(approved),pending=rows.filter(r=>r.status==='pending').length;
 const [y,m]=ym.split('-').map(Number),prev=new Date(Date.UTC(y,m-2,1)).toISOString().slice(0,7),next=new Date(Date.UTC(y,m,1)).toISOString().slice(0,7);
 return <div className="narrow"><h1 style={{fontSize:20}}>スタッフ・管理者の立替経費</h1>
 <Link className="btn" href="/manage/my-expenses">自分の領収書を申請する</Link>
 <div className="row" style={{justifyContent:'space-between',marginBottom:12}}><Link href={'?ym='+prev} className="btn">‹ 前月</Link><b>{ym}分</b><Link href={'?ym='+next} className="btn">翌月 ›</Link></div>
 <section className="card" style={{padding:14,marginBottom:12}}><span className="sub">給与と同時に精算する承認済み立替金</span><div className="num" style={{fontSize:28,fontWeight:700}}>{yen(sum.reimbursement)}</div><p>法人カード・会社払い：{yen(sum.company)}（精算対象外）</p><p>個人立替 支払確認済み：{yen(sum.settled)}</p><p>未処理申請：{pending}件</p><p className="sub">前月の管理者申請で締日を過ぎた未処理分は、前月を開いて差戻し・当月に再申請してください。</p><Link className="btn" href={'/manage/report?ym='+ym}>給与報告Excelへ</Link><p className="sub">承認は振込実行ではありません。法人カード明細との照合も行ってください。既存給与計算は変更しません。</p></section>
 {rows.map(r=><article key={r.id} className="card" style={{padding:12,marginBottom:12}}>
 <div className="row" style={{justifyContent:'space-between',flexWrap:'wrap'}}><b>{r.staff_name}　{yen(r.amount)}</b><span>{r.status==='pending'?'承認待ち':r.status==='approved'?(r.settled_at?'支払確認済み':'承認済み'):'差戻し'}</span></div>
 {r.staff_id===u.id&&<p className="sub">自分の申請です。承認前に原本・支払方法と重複を確認してください。</p>}
 {r.submission_month&&<p className="sub">提出月：{r.submission_month}（変更不可）{r.admin_pay_month&&' ／ 管理者の前月精算：'+r.admin_pay_month}</p>}{r.card_payment_hint&&<p className="err">OCR：カード決済の可能性あり。個人カード／法人カードの明細を照合してください。</p>}
 <p>{r.receipt_date}　{r.payee}／{r.category}</p><p>{r.purpose}</p><p><b>{r.payment_kind==='company'?'会社払い・精算0円':'個人立替'}</b>{r.payment_method&&'　'+PAYMENT_METHOD_LABELS[r.payment_method]}{r.pay_month&&'　'+r.pay_month+'分'}</p>
 <a href={'/api/staff-receipts/'+r.id} target="_blank" rel="noopener noreferrer"><img loading="lazy" src={'/api/staff-receipts/'+r.id} alt="領収書（拡大する）" style={{maxWidth:'100%',maxHeight:220,objectFit:'contain'}}/></a>
 {r.status==='approved'&&r.payment_kind==='personal'&&!r.settled_at&&<>{r.duplicate&&<p className="err">重複候補あり。支払用Excel出力を保留します。先に確認してください。</p>}<Settle id={r.id}/><Revoke id={r.id}/></>}
 {r.reject_reason&&<p className="err">{r.reject_reason}</p>}{r.status==='pending'&&(allowedPayMonth(ym,today,s?.pay_day??10)?<Review id={r.id} month={ym} company={r.payment_kind==='company'} duplicate={r.duplicate} priorAdminMonth={!!r.admin_pay_month}/>:r.admin_pay_month?<Review id={r.id} month={ym} company={r.payment_kind==='company'} closedAdminMonth/>:<p className="err">締済みの月です。当月または支給日前の先月を選択してください。</p>)}
 </article>)}{!rows.length&&<div className="empty">対象の申請はありません</div>}</div>
}
