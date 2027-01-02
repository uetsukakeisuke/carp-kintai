import { requireAdmin, requireUser } from '@/lib/auth';
import { PAYMENT_METHOD_LABELS } from '@/lib/staff-expenses';
import { claimsReady, ownClaims } from '@/lib/staff-expenses-data';
import { sql } from '@/lib/db';
import { jstParts,yen } from '@/lib/time';
import Link from '@/components/IntentLink';
import { ReceiptForm } from './ReceiptForm';
// Both entry points resolve the owner from the authenticated server session;
 // no claimant id, name or role supplied by the form can change that owner.
export async function OwnExpenses({management=false}:{management?:boolean}){
 const u=management?await requireAdmin():await requireUser();
 const title=<h1 style={{fontSize:20,margin:'4px 0 12px'}}>{management?'自分の領収書申請':'経費・旅費精算'}</h1>;
 if(!await claimsReady())return <div className="narrow">{title}<div className="empty">経費精算は準備中です。</div></div>;
 const rows=await ownClaims(u.id);
 const today=jstParts().date,ym=today.slice(0,7);
 const [settings]=management?await sql<{pay_day:number}[]>`select pay_day from settings where id=1`:[];
 const approvedRows=rows.filter(r=>r.payment_kind==='personal'&&r.status==='approved'&&!r.settled_at&&r.pay_month===ym);
 const approved=approvedRows.reduce((s,r)=>s+r.amount,0);
 const travel=approvedRows.filter(r=>r.category==='旅費交通費').reduce((s,r)=>s+r.amount,0);
 const pending=rows.filter(r=>r.payment_kind==='personal'&&r.status==='pending').reduce((s,r)=>s+r.amount,0);
 return <div className="narrow">
 {title}<p className="sub">ログイン中の本人の申請です。共用端末では確認後にログアウトしてください。</p>
 <section className="card" style={{padding:14,marginBottom:12}}><span className="sub">{ym}分（給与とは別の立替金）</span><div className="num" style={{fontSize:28,fontWeight:700}}>{yen(approved)}</div><div>承認済み・給与と同時精算予定</div><p className="sub">内訳：経費 {yen(approved-travel)} ／ 旅費交通費 {yen(travel)}</p><p className="sub">承認待ち個人立替：{yen(pending)}。法人カード・会社払いは精算対象外。実際の振込済みとは異なります。</p></section>
 {management&&<section className="card" style={{padding:12,marginBottom:12}}>
 <b>申請者：{u.name}（ログイン中の本人）</b>
 <p className="sub">自分の経費だけを新規申請します。承認待ちとして保存され、自動承認・振込は行いません。既存の現金経費・旅費精算に入力済みの領収書は再申請しないでください。</p>
 <Link href="/manage/staff-expenses" className="btn">申請の承認・照合へ</Link>
 </section>}
 <ReceiptForm today={today} managementPayDay={management?settings?.pay_day??0:undefined}/>
 <h2 className="sec">申請履歴</h2>{!rows.length?<div className="empty">申請はまだありません</div>:rows.map(r=><article className="card" key={r.id} style={{padding:12,marginBottom:8}}>
 <div className="row" style={{justifyContent:'space-between',flexWrap:'wrap'}}><b>{r.payee}　{yen(r.amount)}</b><span>{r.status==='approved'?(r.settled_at?'支払確認済み':'承認済み'):r.status==='rejected'?'差戻し':'承認待ち'}</span></div>
 <p className="sub">{r.receipt_date}・{r.category}・{r.purpose}</p>
 <p>{r.payment_kind==='company'?'法人カード・会社払い（精算0円）':'個人立替'}{r.payment_method&&'（'+PAYMENT_METHOD_LABELS[r.payment_method]+'）'}{(r.pay_month||r.admin_pay_month||r.submission_month)&&'／'+(r.pay_month||r.admin_pay_month||r.submission_month)+'分'}</p>
 {r.admin_pay_month&&<p className="sub">管理者の前月精算：実提出月 {r.submission_month} ／ 精算対象月 {r.admin_pay_month}</p>}
 {r.reject_reason&&<p className="err">{r.reject_reason}</p>}
 <a href={'/api/staff-receipts/'+r.id} target="_blank" rel="noopener noreferrer">領収書を確認</a>
 </article>)}
 </div>;
}
