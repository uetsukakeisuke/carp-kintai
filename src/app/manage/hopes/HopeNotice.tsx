'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { setHopeNoticeDayAction } from '@/app/actions';
import { useToast } from '@/components/Toast';
import { call, timedOut } from '@/lib/call';

/** シフト希望の提出依頼を、毎月決まった日にスタッフのアプリへ自動で出す設定 */
export function HopeNotice({ day, ready }: { day: number | null; ready: boolean }) {
  const [v, setV] = useState(day === null ? '' : String(day));
  const [pending, start] = useTransition();
  const [toast] = useToast();
  const router = useRouter();
  const save = () => start(async () => {
    const r = await call(() => setHopeNoticeDayAction(v ? Number(v) : null));
    toast(r.ok ? r.message ?? '保存しました' : r.error);
    if (!r.ok && !timedOut(r)) router.refresh();
  });
  return (
    <div className="card hp-notice">
      <div className="hp-notice-main">
        <b>提出依頼の自動通知</b>
        {ready ? (
          <span className="htimes">
            毎月
            <select id="hope-notice-day" className="sel" aria-label="提出依頼を出す日" value={v} onChange={(e) => setV(e.target.value)}>
              <option value="">出さない</option>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}日</option>)}
            </select>
            から
            <button className="btn primary" disabled={pending || v === (day === null ? '' : String(day))} onClick={save}>保存</button>
          </span>
        ) : <span className="sub">使うには、Supabase の SQL Editor で <code>db/update-2026-12-08-hope-notice.sql</code> を実行してください。</span>}
      </div>
      <p className="sub" style={{ margin: 0 }}>
        決めた日から、翌月分のシフト希望をまだ出していないスタッフのアプリに「○月のシフト希望を提出してください」と出します（打刻画面のお知らせと、「シフト希望」のタブの赤い数字）。
        提出するか、締切日を過ぎると消えます。受付開始日がその日より後なら、受付開始日から出ます。月給の人には出しません。
      </p>
    </div>
  );
}
