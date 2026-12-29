import {monthlyDraftRun} from '@/lib/monthly-shift-data';
import {automatedStore,monthlyPeriod,nextMonth} from '@/lib/monthly-shift';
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
  // A secret is required for all monthly writes; merely installing code does not enable automation.
  let monthly:Awaited<ReturnType<typeof monthlyDraftRun>>|null=null;
  if(secret){try{monthly=await monthlyDraftRun();}catch{console.error('[monthly-shift] draft failed');monthly={status:'blocked',storeId:Number(process.env.MONTHLY_DRAFT_STORE_ID),...nextMonth(jstParts().date),reason:'下書き処理エラー（未公開）'};}}
  if (!(await notifyReady())) return NextResponse.json({ ok: true, skipped: 'not ready', photoPurgeOk, monthly });
  if(monthly&&(monthly.status==='draft'||monthly.status==='blocked')){
    try { await sendNow({kind:'monthly_shift_draft',key:`monthly-draft:${monthly.storeId}:${monthly.year}-${monthly.month}:${monthly.status}`,title:monthly.status==='draft'?'翌月シフトの管理者用下書きを保存':'翌月シフトの自動下書き保留',body:monthly.status==='draft'?`追加${monthly.added}件。要確認${monthly.issues?.length??0}件。スタッフにはまだ公開していません。`:monthly.reason??'管理者の確認が必要です',url:`/manage/shifts?store=${monthly.storeId}&ym=${monthly.year}-${String(monthly.month).padStart(2,'0')}`,to:{managers:true}}); } catch { console.error('[monthly-shift] manager notification failed'); }
  }
  const today = jstParts().date;
  const [cy, cm, cd] = today.split('-').map(Number);
  const y = cm === 12 ? cy + 1 : cy, m = cm === 12 ? 1 : cm + 1;
  const day = await hopeNoticeDay();
  const stores = await sql<{ id: number; open: string | null; deadline: string | null }[]>`
    select s.id, p.hope_open::text as open, p.hope_deadline::text as deadline from stores s
    left join shift_periods p on p.store_id = s.id and p.year = ${y} and p.month = ${m} where s.active`;
  const sent: Record<string, unknown>[] = [];
  for (const st of stores) {
    if(automatedStore(st.id)){const p=monthlyPeriod(y,m);st.open??=p.open;st.deadline??=p.deadline;}
    if (st.open && today < st.open) continue;
    if (st.deadline && today > st.deadline) continue;
    const two = st.deadline ? new Date(Date.parse(`${st.deadline}T00:00:00+09:00`) - 2 * 864e5 + 9 * 36e5).toISOString().slice(0, 10) : null;
    const kind = (automatedStore(st.id)?cd===1:day && cd===day) ? 'hope_request' : two === today ? 'hope_reminder' : null;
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
  return NextResponse.json({ ok: true, today, sent, photoPurgeOk, monthly });
}
