import 'server-only';
import { sql, audit } from './db';
import { LOCK, monthKey, partsReady, readParts, colsReady } from './data';
import { checkMove, laterOnly, slotName, fillCount, byStaff, canSelfEdit, deadlineText, SELF_EDIT_HOURS, segmentsOf, subtract, type Slot, type SlotRange } from './slot-rules';
import type { Part } from './shift-parts';
import { jstParts, dateLabel, hm } from './time';
import { notifyLater } from './notify';

// 枠の表は db/update-2026-11-18-slots.sql で作る。作る前でも画面が壊れないよう、あるかどうかを確かめてから使う
let ready: { ok: boolean; at: number } | null = null;
export async function slotsReady(): Promise<boolean> {
  if (ready && (ready.ok || Date.now() - ready.at < 60_000)) return ready.ok;
  let ok = false;
  try {
    const [r] = await sql<{ n: number }[]>`select count(*)::int as n from information_schema.tables
      where table_schema = current_schema() and table_name in ('shift_slots', 'shift_changes', 'shift_notices')`;
    ok = r.n === 3;
  } catch { ok = false; }
  ready = { ok, at: Date.now() };
  return ok;
}
/** 枠のない日の欠員（やめた分）にも「空きが出ました」を出し、誰かが入ったら印をつける列（db/update-2026-12-09-vacancy.sql） */
export const vacancyReady = () => colsReady('vacancy', ['shift_notices'], 'taken_by');
export const NEED_SLOTS_SQL = 'データベースの準備がまだです。Supabase の SQL Editor で db/update-2026-11-18-slots.sql を実行してください';

export async function listSlots(storeId: number, from: string, to: string): Promise<Slot[]> {
  if (!(await slotsReady())) return [];
  return sql<Slot[]>`select id, work_date, start_min, end_min, capacity, label from shift_slots
    where store_id = ${storeId} and work_date between ${from} and ${to} order by work_date, start_min, id`;
}

// ---------------- 店長：枠を作る・変える・消す ----------------
export async function createSlots(actorId: number, storeId: number, dates: string[], start: number, end: number, capacity: number, label: string): Promise<number> {
  const rows = await sql<{ id: number }[]>`insert into shift_slots (store_id, work_date, start_min, end_min, capacity, label, created_by)
    select ${storeId}, d, ${start}, ${end}, ${capacity}, ${label}, ${actorId} from unnest(${dates}::date[]) as d returning id`;
  await audit(actorId, 'slot_create', { storeId, dates: dates.length, start, end, capacity, label });
  return rows.length;
}
export async function updateSlot(actorId: number, id: number, v: { capacity: number; start: number; end: number; label: string }): Promise<boolean> {
  const r = await sql`update shift_slots set capacity = ${v.capacity}, start_min = ${v.start}, end_min = ${v.end}, label = ${v.label} where id = ${id}`;
  if (r.count) await audit(actorId, 'slot_update', { id, ...v });
  return r.count > 0;
}
export async function deleteSlots(actorId: number, ids: number[]): Promise<number> {
  const r = await sql`delete from shift_slots where id = any(${ids}::int[])`;
  if (r.count) await audit(actorId, 'slot_delete', { ids });
  return r.count;
}

// ---------------- スタッフ：自分のシフトに入る・時間を変える・やめる ----------------
type Cell = { start: number; end: number; parts: SlotRange['parts'] };
const cellOf = (r: { start_min: number; end_min: number; parts: unknown }): Cell => ({ start: r.start_min, end: r.end_min, parts: readParts(r.parts) });

export type MoveResult = { ok: true; message: string } | { ok: false; error: string };

/**
 * next：入る・変えたあとの時間（null ならやめる）。
 * 公開済みのシフトと下書きの両方を同じ内容にする（店長があとで公開し直しても消えないように）。
 */
export async function moveMyShift(staffId: number, storeId: number, date: string, next: { start: number; end: number } | null, mode: 'add' | 'change' | 'delete', noticeId?: number): Promise<MoveResult> {
  if (!(await slotsReady())) return { ok: false, error: NEED_SLOTS_SQL };
  const today = jstParts().date;
  if (date < today) return { ok: false, error: '過ぎた日のシフトは変えられません' };
  const late = (start: number) => ({ ok: false as const, error: `シフト開始の${SELF_EDIT_HOURS}時間前（${deadlineText(date, start)}）を過ぎたため、自分では変えられません。店長に連絡してください` });
  if (mode === 'add' && next && !canSelfEdit(date, next.start)) return late(next.start);
  const [y, m] = date.split('-').map(Number);
  const [withP, withV] = await Promise.all([partsReady(), vacancyReady()]);
  let gaps: Part[] = []; // 枠のない日にやめた・短くした時間（欠員）
  let log: unknown = null;
  let freedOut: { slot: Slot; open: number }[] = [];
  let before: Cell | null = null, after: Cell | null = null;
  const res = await sql.begin(async (tx): Promise<MoveResult> => {
    await tx`select pg_advisory_xact_lock(${LOCK.month}, ${monthKey(storeId, y, m)})`; // 同じ月の変更・公開は順番に
    const [period] = await tx<{ status: string }[]>`select status from shift_periods where store_id = ${storeId} and year = ${y} and month = ${m}`;
    if (!period || period.status === 'draft') return { ok: false, error: `${m}月のシフトはまだ公開されていません` };
    const day = await tx<{ staff_id: number; start_min: number; end_min: number; parts: unknown }[]>`
      select staff_id, start_min, end_min, to_jsonb(p)->'parts' as parts from published_shifts p where store_id = ${storeId} and work_date = ${date}`;
    const mine = day.find((r) => r.staff_id === staffId);
    const old = mine ? cellOf(mine) : null;
    const others = byStaff(day.filter((r) => r.staff_id !== staffId)).map(cellOf);
    const slots = await tx<Slot[]>`select id, work_date, start_min, end_min, capacity, label from shift_slots where store_id = ${storeId} and work_date = ${date} order by start_min, id`;

    if (mode === 'add' && old) return { ok: false, error: 'この日はもう出勤予定があります。時間を変えるときは「変更」から' };
    if (mode !== 'add' && !old) return { ok: false, error: 'この日のシフトが見つかりません。画面を開き直してください' };
    if (old && !canSelfEdit(date, old.start)) return late(old.start); // 今のシフトの開始12時間前まで
    if (mode === 'change' && old && next) {
      const e = laterOnly(old, next); if (e) return { ok: false, error: e };
      if (!canSelfEdit(date, next.start)) return late(next.start); // 早めた始まりも12時間より先
    }
    const nxt: Cell | null = next ? { start: next.start, end: next.end, parts: null } : null;
    // 枠のない日の欠員に入る：その欠員の時間ちょうどで、まだ誰も入っていなければよい（早い者勝ち）
    let take: number | null = null;
    if (noticeId) {
      if (!withV) return { ok: false, error: 'データベースの準備がまだです。管理者に連絡してください' };
      const [n] = await tx<{ id: string; start_min: number; end_min: number; taken: string | null }[]>`
        select id, start_min, end_min, to_jsonb(n)->>'taken_by' as taken from shift_notices n
        where id = ${noticeId} and store_id = ${storeId} and work_date = ${date} and slot_id is null for update`;
      if (!n) return { ok: false, error: 'この欠員のお知らせは見つかりません。画面を開き直してください' };
      if (n.taken) return { ok: false, error: 'ほかの人がすでに入りました' };
      if (!nxt || nxt.start !== n.start_min || nxt.end !== n.end_min) return { ok: false, error: '欠員の時間と合いません。画面を開き直してください' };
      take = Number(n.id);
    }
    const c = take && !slots.length ? { ok: true as const, freed: [] } : checkMove(old, nxt, slots, others);
    if (!c.ok) return c;
    if (!slots.length && old) gaps = subtract(segmentsOf(old), segmentsOf(nxt)).filter(([s, e]) => e - s >= 30);

    if (!nxt) {
      await tx`delete from published_shifts where staff_id = ${staffId} and work_date = ${date}`;
      await tx`delete from shifts where staff_id = ${staffId} and work_date = ${date}`;
    } else {
      for (const t of ['published_shifts', 'shifts'] as const) {
        if (withP) await tx`insert into ${tx(t)} (staff_id, work_date, store_id, start_min, end_min, parts) values (${staffId}, ${date}, ${storeId}, ${nxt.start}, ${nxt.end}, null)
          on conflict (staff_id, work_date) do update set store_id = excluded.store_id, start_min = excluded.start_min, end_min = excluded.end_min, parts = null`;
        else await tx`insert into ${tx(t)} (staff_id, work_date, store_id, start_min, end_min) values (${staffId}, ${date}, ${storeId}, ${nxt.start}, ${nxt.end})
          on conflict (staff_id, work_date) do update set store_id = excluded.store_id, start_min = excluded.start_min, end_min = excluded.end_min`;
      }
    }
    const js = (x: Cell | null) => (x ? JSON.stringify(x) : null);
    await tx`insert into shift_changes (store_id, staff_id, work_date, action, before, after)
      values (${storeId}, ${staffId}, ${date}, ${mode}, (${js(old)}::text)::jsonb, (${js(nxt)}::text)::jsonb)`;
    for (const f of c.freed) await tx`insert into shift_notices (store_id, work_date, slot_id, start_min, end_min, label, by_staff)
      values (${storeId}, ${date}, ${f.slot.id}, ${f.slot.start_min}, ${f.slot.end_min}, ${f.slot.label}, ${staffId})`;
    if (withV) {
      for (const [s, e] of gaps) await tx`insert into shift_notices (store_id, work_date, slot_id, start_min, end_min, label, by_staff) values (${storeId}, ${date}, null, ${s}, ${e}, '', ${staffId})`;
      if (take) await tx`update shift_notices set taken_by = ${staffId} where id = ${take}`;
    } else gaps = [];
    log = { storeId, date, before: old, after: nxt };
    freedOut = c.freed; before = old; after = nxt;
    const d = dateLabel(date);
    const msg = mode === 'delete' ? `${d} のシフトをやめました` : mode === 'add' ? `${d} ${hm(nxt!.start)}〜${hm(nxt!.end)} に入りました` : `${d} を ${hm(nxt!.start)}〜${hm(nxt!.end)} に変えました`;
    const told = [...c.freed.map((f) => slotName(f.slot)), ...gaps.map(([s, e]) => `${hm(s)}〜${hm(e)}`)];
    return { ok: true, message: msg + (told.length ? `。${told.join('、')} に空きが出たことを全員にお知らせしました` : '') };
  });
  if (log) await audit(staffId, 'shift_self_' + mode, log); // 記録は順番待ちが終わってから（接続を2本同時に使わないため）
  if (res.ok) {
    const d = dateLabel(date), ym = date.slice(0, 7);
    const [me] = await sql<{ name: string }[]>`select name from staff where id = ${staffId}`;
    const parts = [...freedOut.map((f) => `${slotName(f.slot)}（あと${f.open}人）`), ...gaps.map(([s, e]) => `${hm(s)}〜${hm(e)}（1人）`)];
    if (parts.length) notifyLater({
      kind: 'vacancy', title: '欠員が出ました',
      body: `${d} ${parts.join('、')}。シフト表から入れます（早い者勝ち）`,
      url: `/me/shifts?ym=${ym}&d=${date}`, to: { storeStaff: storeId, except: staffId }, mail: true, mailNote: `やめた人：${me?.name ?? ''}さん`,
      data: { date, by: me?.name ?? null, slots: freedOut.map((f) => ({ id: f.slot.id, label: f.slot.label, start: hm(f.slot.start_min), end: hm(f.slot.end_min), open: f.open })), gaps: gaps.map(([s, e]) => ({ start: hm(s), end: hm(e) })) },
    });
    const t = (x: Cell | null) => (x ? `${hm(x.start)}〜${hm(x.end)}` : '');
    notifyLater({
      kind: 'shift_change', title: 'スタッフがシフトを変えました',
      body: `${me?.name ?? ''}さん ${d}：${mode === 'add' ? `${t(after)} に入りました` : mode === 'delete' ? `${t(before)} をやめました` : `${t(before)} → ${t(after)}`}`,
      url: `/manage/slots?store=${storeId}&ym=${ym}`, to: { managers: true },
      data: { staffId, date, action: mode, before: t(before) || null, after: t(after) || null },
    });
  }
  return res;
}

// ---------------- お知らせ ----------------
export type Notice = { id: number; slot_id: number | null; work_date: string; start_min: number; end_min: number; label: string; created_at: Date; open: number | null; mine: boolean };

/** これからの日の「空きが出ました」（新しい順）。open はいまの空き（枠が消えていれば null） */
export async function listNotices(storeId: number, meId: number): Promise<Notice[]> {
  if (!(await slotsReady())) return [];
  const today = jstParts().date;
  const ns = await sql<{ id: string | number; work_date: string; slot_id: number | null; start_min: number; end_min: number; label: string; created_at: Date; by_staff: number | null; taken: string | null }[]>`
    select id, work_date, slot_id, start_min, end_min, label, created_at, by_staff, to_jsonb(n)->>'taken_by' as taken from shift_notices n
    where store_id = ${storeId} and work_date >= ${today} and created_at > now() - interval '30 days' order by created_at desc limit 30`;
  if (!ns.length) return [];
  const dates = [...new Set(ns.map((n) => n.work_date))];
  const [slots, shifts] = await Promise.all([
    sql<Slot[]>`select id, work_date, start_min, end_min, capacity, label from shift_slots where store_id = ${storeId} and work_date = any(${dates}::date[])`,
    sql<{ staff_id: number; work_date: string; start_min: number; end_min: number; parts: unknown }[]>`select staff_id, work_date, start_min, end_min, to_jsonb(p)->'parts' as parts from published_shifts p where store_id = ${storeId} and work_date = any(${dates}::date[]) order by staff_id`,
  ]);
  return ns.map((n) => {
    const s = slots.find((x) => x.id === n.slot_id);
    // 枠のある空き＝いまの空き人数。枠のない日の欠員＝まだ誰も入っていなければ1人
    const open = n.slot_id === null ? (n.taken ? 0 : 1) : s ? s.capacity - (fillCount(slots.filter((x) => x.work_date === n.work_date), shifts.filter((r) => r.work_date === n.work_date).map(cellOf))[s.id] ?? 0) : null;
    return { id: Number(n.id), slot_id: s ? s.id : null, work_date: n.work_date, start_min: n.start_min, end_min: n.end_min, label: n.label, created_at: n.created_at, open, mine: n.by_staff === meId };
  });
}
/** まだ見ていないお知らせの数（自分が出したものは数えない） */
export async function unseenNotices(staffId: number, storeId: number | null): Promise<number> {
  if (!storeId || !(await slotsReady())) return 0;
  try {
    const [r] = await sql<{ n: number }[]>`select count(*)::int as n from shift_notices n
      where n.store_id = ${storeId} and n.work_date >= ${jstParts().date} and n.created_at > now() - interval '30 days'
        and n.by_staff is distinct from ${staffId}
        and n.created_at > coalesce((select notice_seen_at from staff where id = ${staffId}), 'epoch')`;
    return r.n;
  } catch { return 0; }
}
export async function markNoticesSeen(staffId: number) {
  if (!(await slotsReady())) return;
  await sql`update staff set notice_seen_at = now() where id = ${staffId}`;
}

// ---------------- 店長：スタッフが変えた記録 ----------------
export type ChangeRow = { id: number; staff_name: string; work_date: string; action: 'add' | 'change' | 'delete'; before: Cell | null; after: Cell | null; created_at: Date };
export async function recentChanges(storeId: number, limit = 50): Promise<ChangeRow[]> {
  if (!(await slotsReady())) return [];
  const rows = await sql<(Omit<ChangeRow, 'id'> & { id: string | number })[]>`
    select c.id, s.name as staff_name, c.work_date, c.action, c.before, c.after, c.created_at from shift_changes c join staff s on s.id = c.staff_id
    where c.store_id = ${storeId} order by c.created_at desc limit ${limit}`;
  const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v) as Cell | null;
  return rows.map((r) => ({ ...r, id: Number(r.id), before: parse(r.before), after: parse(r.after) }));
}
