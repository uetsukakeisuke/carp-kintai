'use client';
import Link from '@/components/IntentLink';
import {PRIOR_LABEL,issueHref,type PriorIssue} from '@/lib/prior-punch';

export function PriorPunchReview({issues,count,pending=0,mobile=false,onContinue,onClose,unavailable=false}:{
  issues:PriorIssue[];count:number;pending?:number;mobile?:boolean;onContinue:()=>void;onClose?:()=>void;unavailable?:boolean;
}){
  return <section className="card" aria-label="過去の打刻の確認">
    <h3>{unavailable?'過去の打刻を確認できませんでした':'過去の打刻が未解決です'}</h3>
    {unavailable?<p>通信状況を確認してください。今の打刻は実際の時刻で記録できます。</p>:<>
      <p><b>{count}日分</b>の打刻を確認してください。{pending>0&&<>提出済み（承認待ち）{pending}日分は再申請不要です。</>}</p>
      {!!issues.length&&<ul>{issues.slice(0,10).map(x=><li key={x.date}>{x.date}　{PRIOR_LABEL[x.reason]}{x.pending?'（承認待ち）':mobile?<>　<Link href={issueHref(x.date)}>修正を申請</Link></>:null}</li>)}</ul>}
      <p>{mobile?'実際に働いた時刻を申請してください。':'ご自身のスマホの勤怠カレンダーで正しい時刻を申請するか、店長に修正を依頼してください。'}今回の打刻も、実際の時刻で残してください。</p>
    </>}
    <div className="actions">
      {onClose&&<button className="btn" onClick={onClose}>閉じる</button>}
      <button className="btn primary" onClick={onContinue}>確認した・今回の打刻へ進む</button>
    </div>
  </section>;
}
