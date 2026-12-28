import { hoursLabel, yen } from '@/lib/time';
import type { PayEstimate } from '@/lib/pay-estimate';

export function PayEstimateCard({ estimate, asOf }: {estimate:PayEstimate;asOf:string}) {
  const [year,month] = estimate.month.split('-').map(Number);
  const incomplete = !estimate.hasRate || estimate.missingRateDates.length > 0;
  return <section className="card" style={{margin:'0 0 12px',padding:14}} aria-label="当月の概算給与">
    <div className="row" style={{justifyContent:'space-between',flexWrap:'wrap',gap:4}}>
      <b>{year}年{month}月の概算給与(仮)</b>
      <span className="sub">{asOf} 時点</span>
    </div>
    <div className="num" style={{fontSize:30,fontWeight:700,margin:'10px 0 4px'}}>{estimate.hasRate ? yen(estimate.amount) : '—'}</div>
    <div className="sub">税・控除前の概算基本給{incomplete && '（集計可能な分のみ）'}</div>
    <p style={{fontWeight:700,margin:'12px 0 5px'}}>累計実働 {hoursLabel(estimate.minutes)}（{estimate.days}日）</p>
    {estimate.groups.map(g=><div className="sub" key={g.hourly}>{hoursLabel(g.minutes)} × 時給 {yen(g.hourly)}{estimate.groups.length>1 && ' ＝ '+yen(g.amount)}</div>)}
    {estimate.live && <p className="sub">勤務中の本日分（仮）：{hoursLabel(estimate.live.minutes)}・{yen(estimate.live.amount)}。休憩の自動控除で金額が減ることがあります。</p>}
    {!!estimate.missingDates.length && <p style={{color:'#a85a00',margin:'8px 0'}}>退勤などの打刻がない過去勤務 {estimate.missingDates.length}日分は未集計。修正申請を確認してください。</p>}
    {incomplete && <p style={{color:'#a85a00',margin:'8px 0'}}>時給未登録のため、一部または全部を集計できません。</p>}
    <p className="sub" style={{margin:'10px 0 0',lineHeight:1.55}}>打刻・休憩・承認済みの修正を反映し、表示中は約1分ごとに更新します。時給×実働時間の概算です。時間外・深夜・休日の割増、通勤手当、税・社会保険などは含みません。正式な支給額・手取り額ではありません。</p>
  </section>;
}
