import Link from '@/components/IntentLink';

/** 勤怠実績の「日ごと」と「月の一覧」の切り替え */
export function AttendanceTabs({ active, store }: { active: 'day' | 'month'; store?: number }) {
  const q = store ? `?store=${store}` : '';
  return (
    <div className="seg att-tabs" role="tablist" aria-label="表示">
      <Link role="tab" aria-selected={active === 'day'} className={active === 'day' ? 'on' : ''} href={`/manage/attendance${q}`}>日ごと</Link>
      <Link role="tab" aria-selected={active === 'month'} className={active === 'month' ? 'on' : ''} href={`/manage/attendance/month${q}`}>月の一覧</Link>
    </div>
  );
}
