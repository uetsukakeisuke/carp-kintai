'use client';
import { useEffect, useState } from 'react';
import { shiftDeviation, deviationText, type WorkPunch, type ShiftPlan } from '@/lib/shift-deviation';
import Link from '@/components/IntentLink';
import { dailyLimit } from '@/lib/work-rules';

export function DailyLimitBanner({ punches, minute, date, serverNow, plan }: { punches: WorkPunch[]; minute: number; date: string; serverNow: number; plan: ShiftPlan | null }) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const start = Date.now();
    setNow(serverNow);
    const t = setInterval(() => setNow(serverNow + Date.now() - start), 15_000);
    return () => clearInterval(t);
  }, [serverNow]);
  const limit = dailyLimit(punches, minute + Math.floor(Math.max(0, now - serverNow) / 60_000), date);
  const deviation = shiftDeviation(punches,date,plan,minute + Math.floor(Math.max(0,now-serverNow)/60_000));
  const h = (min:number)=>`${Math.floor(min/60)}時間${min%60}分`;
  return <>
    {deviation.reason !== 'none' && <div className="banner bad" role="alert"><span><b>{deviationText(deviation)}。</b> 実績 {h(deviation.actualMin)}、シフト内 {h(deviation.insideMin)}、シフト外 {h(deviation.outsideMin)}{deviation.uncertain?'（休憩・退勤未確認の参考値）':''}。予定外の勤務は管理者に確認してください。実際の打刻は削りません。</span></div>}
    {deviation.report !== 'none' && <Link className="banner bad" href={`/me/calendar?ym=${date.slice(0,7)}&d=${date}`}><span><b>{deviation.report==='required'?'実働8時間超・勤務報告書が必要':'8時間超の可能性・休憩と退勤時刻を確認'}</b>　実際の勤務を記録し、報告してください。</span></Link>}
    {limit.kind !== 'none' && <div className={`banner ${limit.kind === 'stop' ? 'bad' : 'warn'} work-alert`} role="alert">
    <span><b>{limit.kind === 'stop' ? '1日の勤務8時間：作業を終了してください。' : limit.kind === 'warning' ? '1日の勤務6時間：休憩と退勤予定を確認してください。' : '1日の勤務4時間：勤務時間を確認してください。'}</b>
      累計 {Math.floor(limit.workMin / 60)}時間{limit.workMin % 60}分{limit.estimated && '（休憩未確認のため最大値の目安）'}。
      退勤時刻は実際に勤務を終えた時刻で記録してください。8時間を超えて働いた場合も、その時間を正しく打刻・申請してください。</span>
  </div>}</>;
}
