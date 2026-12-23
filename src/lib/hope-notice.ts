import 'server-only';
import { cache } from 'react';
import { sql } from './db';
import { colsReady } from './data';
import { jstParts } from './time';

// シフト希望の提出依頼（毎月決まった日から、翌月分をまだ出していないスタッフのアプリに出す）
export const hopeNoticeReady = () => colsReady('hope_notice', ['settings'], 'hope_notice_day');

export async function hopeNoticeDay(): Promise<number | null> {
  try {
    const [r] = await sql<{ d: number | null }[]>`select (to_jsonb(s)->>'hope_notice_day')::int as d from settings s where id = 1`;
    return r?.d ?? null;
  } catch { return null; }
}

export type HopeRequest = { year: number; month: number; deadline: string | null };
/**
 * いま出す提出依頼（なければ null）。
 * 依頼日（毎月○日）を過ぎていて、翌月分の受付中（受付開始日〜締切日）で、まだ提出していないとき。
 * 月給の人（役員など）には出さない。
 */
export const hopeRequestFor = cache(async (staffId: number, storeId: number | null): Promise<HopeRequest | null> => {
  if (!storeId) return null;
  const day = await hopeNoticeDay();
  if (!day) return null;
  const today = jstParts().date;
  const [cy, cm, cd] = today.split('-').map(Number);
  if (cd < day) return null;
  const year = cm === 12 ? cy + 1 : cy, month = cm === 12 ? 1 : cm + 1;
  try {
    const [r] = await sql<{ open: string | null; deadline: string | null; sub: boolean; monthly: boolean }[]>`
      select p.hope_open as open, p.hope_deadline as deadline,
        exists(select 1 from hope_submissions h where h.staff_id = ${staffId} and h.year = ${year} and h.month = ${month}) as sub,
        coalesce((select pay_type = 'monthly' from staff where id = ${staffId}), false) as monthly
      from (select 1) x left join shift_periods p on p.store_id = ${storeId} and p.year = ${year} and p.month = ${month}`;
    if (!r || r.sub || r.monthly) return null;
    if (r.open && today < r.open) return null;
    if (r.deadline && today > r.deadline) return null;
    return { year, month, deadline: r.deadline };
  } catch { return null; }
});
