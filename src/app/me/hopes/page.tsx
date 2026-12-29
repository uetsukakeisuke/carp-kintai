import {automatedStore,monthlyPeriod} from '@/lib/monthly-shift';
import Link from '@/components/IntentLink';
import { requireUser } from '@/lib/auth';
import { sql } from '@/lib/db';
import { jstParts, daysInMonth, ymd } from '@/lib/time';
import { HopeForm } from './HopeForm';
import { readParts } from '@/lib/data';
import { listSlots } from '@/lib/slots';
import type { SlotRange } from '@/lib/slot-rules';

export default async function HopesPage({ searchParams }: { searchParams: Promise<{ ym?: string }> }) {
  const u = await requireUser();
  const sp = await searchParams;
  const now = jstParts().date;
  const [cy, cm] = now.split('-').map(Number);
  const def = cm === 12 ? `${cy + 1}-01` : `${cy}-${String(cm + 1).padStart(2, '0')}`;
  const ym = /^\d{4}-\d{2}$/.test(sp.ym ?? '') ? sp.ym! : def;
  const [y, m] = ym.split('-').map(Number);
  const from = ymd(y, m, 1), to = ymd(y, m, daysInMonth(y, m));
  const [hopes, [sub], [rawPeriod], slots, others] = await Promise.all([
    sql<{ work_date: string; start_min: number; end_min: number; parts: unknown }[]>`select work_date, start_min, end_min, to_jsonb(h)->'parts' as parts from shift_hopes h where staff_id = ${u.id} and work_date between ${from} and ${to}`,
    sql<{ submitted_at: Date }[]>`select submitted_at from hope_submissions where staff_id = ${u.id} and year = ${y} and month = ${m}`,
    sql<{ hope_open: string | null; hope_deadline: string | null; status: string }[]>`select hope_open, hope_deadline, status from shift_periods where store_id = ${u.store_id ?? 0} and year = ${y} and month = ${m}`,
    u.store_id ? listSlots(u.store_id, from, to) : Promise.resolve([]),
    // ほかの人の希望（枠の埋まり具合を数えるだけ。名前は出さない）
    sql<{ staff_id: number; work_date: string; start_min: number; end_min: number; parts: unknown }[]>`select h.staff_id, h.work_date, h.start_min, h.end_min, to_jsonb(h)->'parts' as parts
      from shift_hopes h join staff s on s.id = h.staff_id where s.store_id = ${u.store_id ?? 0} and h.staff_id <> ${u.id} and h.work_date between ${from} and ${to} order by h.staff_id`,
  ]);
  const auto=automatedStore(u.store_id)?monthlyPeriod(y,m):null;
  const period={status:rawPeriod?.status,hope_open:rawPeriod?.hope_open??auto?.open??null,hope_deadline:rawPeriod?.hope_deadline??auto?.deadline??null};
  const slotView = slots;
  // ほかの人の希望の時間だけ（枠の人数を数える用。誰かは渡さない）
  const otherRanges: Record<string, SlotRange[]> = {};
  for (const o of others) if (slots.some((x) => x.work_date === o.work_date)) (otherRanges[o.work_date] ??= []).push({ start: o.start_min, end: o.end_min, parts: readParts(o.parts) });
  const locked = !!period?.hope_deadline && now > period.hope_deadline;
  const notOpen = !!period?.hope_open && now < period.hope_open;
  const months = [0, 1, 2].map((i) => { const mm = ((cm - 1 + i) % 12) + 1, yy = cy + Math.floor((cm - 1 + i) / 12); return `${yy}-${String(mm).padStart(2, '0')}`; });
  return (
    <div className="narrow">
      <div className="chips" style={{ marginBottom: 12 }}>
        {months.map((x) => <Link key={x} className={`btn${x === ym ? ' primary' : ''}`} href={`/me/hopes?ym=${x}`}>{Number(x.slice(5))}月分</Link>)}
      </div>
      {!locked && !notOpen && <div className={`banner${sub ? '' : ' warn'}`}>
        <span>
          {sub ? <b>提出済み</b> : <b>{m}月のシフト希望{period?.hope_deadline ? `を ${Number(period.hope_deadline.slice(5, 7))}月${Number(period.hope_deadline.slice(8))}日までに` : 'を'}提出してください</b>}
          {sub && period?.hope_deadline && !locked && `　締切（${Number(period.hope_deadline.slice(5, 7))}/${Number(period.hope_deadline.slice(8))}）までは何度でも直せます。`}
          <br />{slotView.length > 0
            ? <>基本は、あらかじめ用意された<b>勤務枠</b>を押して希望を出します。<b>先着ではありません</b>。締切のあとに店長がまとめて決めるので、「希望多め」の枠も出したい分だけ出してください。枠に合わない日やテレワークの日は「＋ 枠以外の時間」で自由に入れてください（土日も可）。</>
            : <>出勤できる日だけ「＋ 時間を入れる」か「＋ コマで選ぶ」（授業に合わせて1〜5限から選ぶ）を押してください。</>}
          何も入れない日は出勤しない日になります。
        </span>
      </div>}
      {notOpen ? <div className="empty"><b>まだ受付前です</b>{m}月分は {Number(period!.hope_open!.slice(5, 7))}月{Number(period!.hope_open!.slice(8))}日から入力できます。</div>
        : locked ? <div className="empty"><b>{m}月分の受付は締め切りました</b>
            {period?.status === 'published' || period?.status === 'changed'
              ? <>{m}月のシフトは<Link href={`/me/shifts?ym=${ym}`}>シフト表</Link>で見られます。変更したいときは店長に相談してください。</>
              : '変更したいときは店長に相談してください。'}</div>
        : <HopeForm year={y} month={m} initial={hopes.map((h) => ({ date: h.work_date, start: h.start_min, end: h.end_min, parts: readParts(h.parts) }))} submitted={!!sub} slots={slotView} otherRanges={otherRanges} />}
    </div>
  );
}
