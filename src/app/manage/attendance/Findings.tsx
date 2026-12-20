import Link from '@/components/IntentLink';
import { CODE_LABEL, type Finding } from '@/lib/anomaly';
import { dateLabel } from '@/lib/time';

/** 自動チェックの結果。重いもの（赤）から。押すとその日の画面へ */
export function Findings({ items, storeId, title = '勤怠の自動チェック', open = false, limit = 60 }: {
  items: (Finding & { name: string })[]; storeId?: number; title?: string; open?: boolean; limit?: number;
}) {
  const bad = items.filter((x) => x.level === 'bad').length, warn = items.filter((x) => x.level === 'warn').length, info = items.length - bad - warn;
  if (!items.length) return <div className="banner ok"><span><b>{title}：</b>気になる打刻は見つかりませんでした。</span></div>;
  return (
    <details className={`card fnd${bad ? ' has-bad' : ''}`} open={open || undefined}>
      <summary>
        <b>{title}</b>
        {bad > 0 && <span className="fnd-n bad">要対応 {bad}</span>}
        {warn > 0 && <span className="fnd-n warn">確認 {warn}</span>}
        {info > 0 && <span className="fnd-n info">参考 {info}</span>}
        <span className="sub fnd-hint">押して開く</span>
      </summary>
      <ul className="fnd-list">
        {items.slice(0, limit).map((x, i) => (
          <li key={i} className={`lv-${x.level}`}>
            <Link href={`/manage/attendance?${storeId ? `store=${storeId}&` : ''}d=${x.date}`}>
              <span className="fnd-d num">{dateLabel(x.date)}</span>
              <b className="fnd-name">{x.name}</b>
              <span className={`flag f-${x.level === 'bad' ? 'late' : x.level === 'warn' ? 'ot' : 'info'}`}>{CODE_LABEL[x.code] ?? x.code}</span>
              <span className="sub fnd-t">{x.text}</span>
            </Link>
          </li>
        ))}
      </ul>
      {items.length > limit && <p className="sub">ほか {items.length - limit} 件</p>}
      <p className="sub" style={{ margin: '6px 0 0' }}>
        押し忘れ・休憩の不足・8時間超・シフトとのずれ・連打・深夜の打刻・いつもと違う時間などを自動で探しています（赤＝直す必要あり、黄＝確認、灰＝参考）。押すとその日の画面で直せます。
      </p>
    </details>
  );
}
