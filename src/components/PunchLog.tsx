import { autoBreakDay, enteredBreak, type PunchKind } from '../lib/calc';
import { hm } from '../lib/time';

/** 修正申請で「この打刻を取り消す（なかったことにする）」を表す時刻 */
export const DEL_MIN = -1;
export const reqTime = (m: number, hm: (x: number) => string) => (m === DEL_MIN ? '取り消し' : hm(m));
export const PUNCH_LABEL: Record<PunchKind, string> = { in: '出勤', break_start: '休憩開始', break_end: '休憩終了', out: '退勤' };
/** 修正申請の中身を [名前, 値] で。休憩を自動で引く日は、休憩の組を「休憩 30分」とまとめる */
export function reqLabels(items: { kind: PunchKind; minute: number }[], date: string): [string, string][] {
  const one = (q: { kind: PunchKind; minute: number }): [string, string] => [PUNCH_LABEL[q.kind], q.minute === DEL_MIN ? '取り消し' : hm(q.minute)];
  if (!autoBreakDay(date)) return items.map(one);
  const out = items.filter((q) => q.kind === 'in' || q.kind === 'out').map(one);
  const a = items.find((q) => q.kind === 'break_start'), b = items.find((q) => q.kind === 'break_end');
  if (!a !== !b) out.push(one((a ?? b)!)); // 切り替え前に出された、片方だけの申請
  if (a && b) { const total = enteredBreak(items)??0; out.push(['休憩', a.minute === DEL_MIN ? '自動に戻す' : total===0 ? 'なし' : `${total}分`]); }
  return out;
}
export const STATE_LABEL: Record<string, string> = { none: '—', before: '出勤前', working: '勤務中', break: '休憩中', done: '退勤済み', missing: '退勤の打刻なし', absent: '未出勤' };

export function PunchLog({ punches }: { punches: { kind: PunchKind; minute: number; original_minute?: number | null; correction_reason?: string | null; face?: string | null; via?: string | null }[] }) {
  if (!punches.length) return <span className="sub">打刻なし</span>;
  return (
    <>
      {punches.map((p, i) => (
        <span className="lg" key={i}>
          <span className="lk">{PUNCH_LABEL[p.kind]}</span><span className="num">{hm(p.minute)}</span>
          {p.face === 'mismatch' ? <span className="flag f-late" title="顔が登録と一致しませんでした">顔 要確認</span>
            : p.face === 'skipped' ? <span className="flag f-ot" title="顔の確認なしで打刻されました">顔なし</span>
            : p.face === 'file' ? <span className="flag f-ot" title="カメラではなく画像ファイルで顔を確認しました">画像で確認</span>
            : p.face === 'reregistered' ? <span className="flag f-ot" title="打刻した端末で顔を登録し直しました">顔を再登録</span>
            : p.face === 'registered' ? <span className="flag" title="打刻した端末ではじめて顔を登録しました">顔を登録</span> : null}
          {p.via === 'auto' ? <span className="flag f-late" title={p.correction_reason ?? '自動で退勤'}>自動退勤</span>
            : p.correction_reason ? <span className="ed" title={`修正前：${p.original_minute != null ? hm(p.original_minute) : '記録なし'}／理由：${p.correction_reason}`}>修正済み</span> : null}
        </span>
      ))}
    </>
  );
}
