'use client';
import { useEffect, useState } from 'react';
import type { Punch } from '@/lib/calc';
import { dailyLimit } from '@/lib/work-rules';

export function DailyLimitBanner({ punches, minute, date, serverNow }: { punches: Punch[]; minute: number; date: string; serverNow: number }) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const start = Date.now();
    setNow(serverNow);
    const t = setInterval(() => setNow(serverNow + Date.now() - start), 15_000);
    return () => clearInterval(t);
  }, [serverNow]);
  const limit = dailyLimit(punches, minute + Math.floor(Math.max(0, now - serverNow) / 60_000), date);
  if (limit.kind === 'none') return null;
  return <div className={`banner ${limit.kind === 'stop' ? 'bad' : 'warn'} work-alert`} role="alert">
    <span><b>{limit.kind === 'stop' ? '1日の勤務8時間：作業を終了してください。' : limit.kind === 'warning' ? '1日の勤務6時間：休憩と退勤予定を確認してください。' : '1日の勤務4時間：勤務時間を確認してください。'}</b>
      累計 {Math.floor(limit.workMin / 60)}時間{limit.workMin % 60}分{limit.estimated && '（休憩未確認のため最大値の目安）'}。
      退勤時刻は実際に勤務を終えた時刻で記録してください。8時間を超えて働いた場合も、その時間を正しく打刻・申請してください。</span>
  </div>;
}
