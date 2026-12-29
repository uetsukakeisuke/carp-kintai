import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { purgeExpiredPunchPhotos } from '@/lib/punch-photo-data';
import { sendNow, notifyReady } from '@/lib/notify';
import { hopeNoticeDay } from '@/lib/hope-notice';
import { jstParts, dateLabel } from '@/lib/time';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// 毎朝9時（日本時間）に Vercel が呼ぶ（vercel.json の crons）。
// シフト希望の提出依頼（毎月○日）と、締切2日前のお願いを、まだ出していない人に送る。
// 同じ通知は鍵で1回だけなので、何回呼ばれても二重には送らない。
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  // Cleanup independently of notification configuration, only on an authenticated cron.
  let photoPurgeOk: boolean | null = null;
  if(secret) { try { await purgeExpiredPunchPhotos(); photoPurgeOk = true; } catch { photoPurgeOk = false; console.error("[punch-photo] 期限切れ写真の削除に失敗"); } }
  if (!(await notifyReady())) return NextResponse.json({ ok: true, skipped: 'not ready', photoPurgeOk });
  const today = jstParts().date;
  const [cy, cm, cd] = today.split('-').map(Number);
  const y = cm === 12 ? cy + 1 : cy, m = cm === 12 ? 1 : cm + 1;
  const day = await hopeNoticeDay();
  const stores = await sql<{ id: number; open: string | null; deadline: string | null }[]>`
    select s.id, p.hope_open::text as open, p.hope_deadline::text as deadline from stores s
    left join shift_periods p on p.store_id = s.id and p.year = ${y} and p.month = ${m} where s.active`;
  const sent: Record<string, unknown>[] = [];
  for (const st of stores) {
    if (st.open && today < st.open) continue;
    if (st.deadline && today > st.deadline) continue;
    const two = st.deadline ? new Date(Date.parse(`${st.deadline}T00:00:00+09:00`) - 2 * 864e5 + 9 * 36e5).toISOString().slice(0, 10) : null;
    const kind = day && cd === day ? 'hope_request' : two === today ? 'hope_reminder' : null;
    if (!kind) continue;
    // まだ出していない人（月給の人は除く）
    const ids = (await sql<{ id: number }[]>`
      select s.id from staff s where s.active and s.store_id = ${st.id} and coalesce(to_jsonb(s)->>'pay_type', 'hourly') <> 'monthly'
        and not exists (select 1 from hope_submissions h where h.staff_id = s.id and h.year = ${y} and h.month = ${m})`).map((r) => r.id);
    if (!ids.length) continue;
    const dl = st.deadline ? `（締切 ${dateLabel(st.deadline)}）` : '';
    const r = await sendNow({
      kind, key: `${kind}:${st.id}:${y}-${m}`,
      title: kind === 'hope_request' ? `${m}月のシフト希望を提出してください` : `${m}月のシフト希望の締切が近づいています`,
      body: kind === 'hope_request' ? `アプリの「希望」から出してください${dl}` : `まだ提出されていません${dl}。アプリの「希望」から出してください`,
      url: `/me/hopes?ym=${y}-${String(m).padStart(2, '0')}`, to: { staffIds: ids }, data: { year: y, month: m, deadline: st.deadline },
    });
    sent.push({ store: st.id, kind, ...r });
  }
  return NextResponse.json({ ok: true, today, sent, photoPurgeOk });
}
