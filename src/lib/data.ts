import 'server-only';
import { storePunchPhoto } from './punch-photo-data';
import type postgres from 'postgres';
import { sql, audit } from './db';
import { autoBreakDay, decideWorkDay, summarizeDay, type Punch, type PunchKind, type WageRate } from './calc';
import { pairedBreaks, requestedWork, validBreakRequest, validateBreakPairs } from './break-duration';
import { allowedActualPunches, isProvisionalOut } from './work-rules';
import { addDays, DAY_BOUNDARY_MIN, jstParts, ymd, daysInMonth } from './time';
import { cleanParts, type Part } from './shift-parts';
import { attendancePunches, type ValidBulkAttendance } from './attendance-bulk';
import type { BulkShift } from './shift-bulk';

export interface Store { id: number; name: string; sort: number; active: boolean; budget_weekday: number; budget_friday: number; budget_weekend: number }
export interface StaffRow {
  id: number; name: string; kana: string | null; role: 'staff' | 'manager' | 'admin'; employment: string; pay_type: 'hourly' | 'monthly';
  store_id: number | null; transport_per_day: number; commute_means: string | null; active: boolean; sort: number;
  pin_must_change: boolean; locked_until: Date | null;
}

export async function listStores(includeInactive = false): Promise<Store[]> {
  return sql<Store[]>`select id, name, sort, active, budget_weekday, budget_friday, budget_weekend from stores
    where ${includeInactive} or active order by sort, id`;
}

export async function listStaff(opts: { storeId?: number; includeInactive?: boolean } = {}): Promise<StaffRow[]> {
  return sql<StaffRow[]>`select id, name, kana, role, employment, pay_type, store_id, transport_per_day, commute_means, active, sort, pin_must_change, locked_until
    from staff where (${opts.includeInactive ?? false} or active) and (${opts.storeId ?? null}::int is null or store_id = ${opts.storeId ?? null})
    order by sort, kana nulls last, id`;
}

export async function ratesFor(staffIds: number[]): Promise<Map<number, WageRate[]>> {
  const m = new Map<number, WageRate[]>();
  if (!staffIds.length) return m;
  const rows = await sql<{ staff_id: number; effective_from: string; hourly: number }[]>`
    select staff_id, effective_from, hourly from wage_rates where staff_id = any(${staffIds}) order by effective_from`;
  for (const r of rows) {
    const l = m.get(r.staff_id) ?? [];
    l.push({ effective_from: r.effective_from, hourly: r.hourly });
    m.set(r.staff_id, l);
  }
  return m;
}

export async function minWages() {
  return sql<{ effective_from: string; hourly: number }[]>`
    select m.effective_from, m.hourly from min_wages m join settings s on s.min_wage_region = m.region order by m.effective_from`;
}

// ---------------- 打刻 ----------------
export interface PunchRow { id: number; staff_id: number; store_id: number | null; work_date: string; kind: PunchKind; minute: number; via: string; original_minute: number | null; correction_reason: string | null; face: 'ok' | 'mismatch' | 'skipped' | 'registered' | 'reregistered' | null }

/** q：トランザクションの中から読むときは tx を渡す（同じ接続で読む） */
export async function punchesBetween(from: string, to: string, staffId?: number, q: postgres.Sql = sql): Promise<PunchRow[]> {
  return q<PunchRow[]>`select id, staff_id, store_id, work_date, kind, minute, via, original_minute, correction_reason, face
    from punches where not voided and work_date between ${from} and ${to}
    and (${staffId ?? null}::int is null or staff_id = ${staffId ?? null})
    order by work_date, minute, id`;
}

/**
 * 打刻する勤務日と時刻（分）を決める。
 * 深夜 5:00 より前で、前日の勤務が退勤していなければ「前日の続き」（例：翌1:30 → 前日の 25:30）。
 */
export async function resolveWorkDay(staffId: number, now = new Date(), q: postgres.Sql = sql): Promise<{ date: string; minute: number; punches: PunchRow[] }> {
  const t = jstParts(now);
  if (t.minute < DAY_BOUNDARY_MIN) {
    const prev = addDays(t.date, -1);
    const pp = await punchesBetween(prev, prev, staffId, q);
    const d = decideWorkDay(t, prev, pp.length ? pp[pp.length - 1].kind : 'none');
    if (d.date === prev) return { ...d, punches: pp };
  }
  const tp = await punchesBetween(t.date, t.date, staffId, q);
  return { date: t.date, minute: t.minute, punches: tp };
}

// 同時に動くと困る処理の順番待ち（トランザクションの間だけ。pg_advisory_xact_lock の1つ目の番号）
export const LOCK = { punch: 7101, hopes: 7102, month: 7103 } as const;
/** 店舗と月を1つの番号に（月ごとの公開・取り込みの順番待ち用） */
export const monthKey = (storeId: number, year: number, month: number) => storeId * 10000 + (year - 2000) * 12 + month;

export async function recordPunch(staffId: number, kind: PunchKind, via: 'mobile' | 'terminal', face: { face: string; distance: number | null } | null = null, photo?: unknown): Promise<{ ok: true; date: string; minute: number; photoSaved?: boolean; over8?: boolean; replacedProvisional?: boolean } | { ok: false; error: string }> {
  // 同じ人の打刻は1つずつ順番に（スマホと店舗端末から同時に押されても、同じ打刻を二重に入れない）
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK.punch}, ${staffId})`;
    const day = await resolveWorkDay(staffId, new Date(), tx as unknown as postgres.Sql); // 順番が来てから、同じ接続で今の打刻を読む
    if (kind === 'break_start' && autoBreakDay(day.date)) return { ok: false as const, error: '休憩の打刻はなくなりました（自動で引きます）。画面を更新してください。' };
    if (!allowedActualPunches(day.punches, day.date).includes(kind)) return { ok: false as const, error: 'いまはこの打刻はできません。画面を更新して状態を確認してください。' };
    const last = day.punches[day.punches.length - 1];
    const replacedProvisional = !!last && kind === 'out' && isProvisionalOut(last);
    if (last && !replacedProvisional && day.minute - last.minute < 1 && last.kind === kind) return { ok: false as const, error: '同じ打刻が続けて押されました。' };
    const [st] = await tx<{ store_id: number | null }[]>`select store_id from staff where id = ${staffId}`;
    // 仮退勤だけを無効にして実際の打刻を追加する。元データは履歴に残す。
    if (replacedProvisional) await tx`update punches set voided = true, correction_reason = '本人の実際の退勤打刻で置き換え' where id = ${last.id} and via = 'auto' and original_minute is null and not voided`;
    const [inserted] = await tx<{id:string}[]>`insert into punches (staff_id, store_id, work_date, kind, minute, via, face, face_distance) values (${staffId}, ${st?.store_id ?? null}, ${day.date}, ${kind}, ${day.minute}, ${via}, ${face?.face ?? null}, ${face?.distance ?? null}) returning id`;
    let photoSaved: boolean | undefined;
    if(photo!==undefined && face && ['ok','mismatch','registered','reregistered','file'].includes(face.face)){
      // Evidence must belong to the same new punch. Failure must not lose the time record.
      try { photoSaved=await tx.savepoint(async sp=>storePunchPhoto(sp as unknown as postgres.Sql,inserted.id,photo)); } catch { photoSaved=false; }
    }
    const actual = summarizeDay([...(replacedProvisional ? day.punches.slice(0, -1) : day.punches), { kind, minute: day.minute }], { date: day.date, now: day.minute });
    return { ok: true as const, date: day.date, minute: day.minute, over8: kind === 'out' && actual.workMin > 480, replacedProvisional, photoSaved };
  });
}

// ---------------- 打刻修正の申請 ----------------
export class InvalidBreakRequest extends Error {}
const BREAK_INVALID = '実際の出退勤の区間内で休憩時間を確認し直してください。中抜けは二重に差し引けません。';
function assertValidBreakChange(date:string,punches:Punch[],items:Punch[]) {
  if(!autoBreakDay(date))return;
  if(!validBreakRequest(punches,items))throw new InvalidBreakRequest(BREAK_INVALID);
  // 出退勤を短くした結果、すでにある休憩が勤務区間の外に出ないようにする。
  if(!pairedBreaks(items).length && items.some(p=>p.kind==='in'||p.kind==='out')){
    const old=pairedBreaks(punches);
    if(old.length&&!validateBreakPairs(requestedWork(punches,items),old))
      throw new InvalidBreakRequest('出退勤の変更で以前の休憩が区間外になります。実際の休憩も一緒に確認してください。');
  }
}
export interface CorrectionRow { id: number; staff_id: number; staff_name: string; work_date: string; kind: PunchKind; minute: number; reason: string; status: 'pending' | 'approved' | 'rejected'; created_at: Date }

export async function listCorrections(opts: { status?: string; staffId?: number } = {}): Promise<CorrectionRow[]> {
  return sql<CorrectionRow[]>`select c.id, c.staff_id, s.name as staff_name, c.work_date, c.kind, c.minute, c.reason, c.status, c.created_at
    from correction_requests c join staff s on s.id = c.staff_id
    where (${opts.status ?? null}::text is null or c.status = ${opts.status ?? null})
      and (${opts.staffId ?? null}::int is null or c.staff_id = ${opts.staffId ?? null})
    order by c.created_at desc limit 200`;
}

/**
 * 1回の申請で、出勤・休憩・退勤をまとめて申請する（打刻ごとに1行ずつ入れる）。
 * 同じ日・同じ種類のまだ承認されていない申請があれば、新しい申請で置き換える。
 */
export async function requestCorrections(staffId: number, date: string, items: { kind: PunchKind; minute: number }[], reason: string): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK.punch}, ${staffId})`;
    const ps=await punchesBetween(date,date,staffId,tx as unknown as postgres.Sql);
    assertValidBreakChange(date,ps,items);
    await tx`delete from correction_requests where staff_id = ${staffId} and work_date = ${date} and status = 'pending' and kind = any(${items.map((x) => x.kind)}::text[])`;
    await tx`insert into correction_requests (staff_id, work_date, kind, minute, reason)
      select ${staffId}, ${date}, u.kind, u.minute, ${reason} from unnest(${items.map((x) => x.kind)}::text[], ${items.map((x) => x.minute)}::int[]) as u(kind, minute)`;
  });
}

/** 申請を承認・却下する（まとめて出された申請は ids をまとめて渡す）。ほかの人が先に処理していたものは何もしない。処理した件数を返す */
export async function decideCorrections(actorId: number, ids: number[], approve: boolean): Promise<number> {
  const done = await sql.begin(async (tx) => {
    const cs = await tx<CorrectionRow[]>`select * from correction_requests where id = any(${ids}::bigint[]) and status = 'pending' order by id for update`;
    if (!cs.length) return [] as number[];
    for (const sid of [...new Set(cs.map((c) => c.staff_id))].sort((a, b) => a - b)) await tx`select pg_advisory_xact_lock(${LOCK.punch}, ${sid})`;
    const bundled=new Set<string>();
    if(approve) {
      const groups = new Map<string,CorrectionRow[]>();
      for(const c of cs) {
        const k=`${c.staff_id}|${c.work_date}`;
        (groups.get(k)??groups.set(k,[]).get(k)!).push(c);
      }
      for(const [key,items] of groups) {
        const {staff_id,work_date}=items[0];
        if(!autoBreakDay(work_date))continue;
        const ps=await punchesBetween(work_date,work_date,staff_id,tx as unknown as postgres.Sql);
        const bs=pairedBreaks(items);
        if(bs.length){
          const pending=await tx<{id:number}[]>`select id from correction_requests where staff_id=${staff_id} and work_date=${work_date} and kind in ('break_start','break_end') and status='pending'`;
          const selected=new Set(items.map(c=>Number(c.id)));
          if(pending.some(p=>!selected.has(Number(p.id))))throw new InvalidBreakRequest('休憩の開始・終了をまとめて選んで承認してください。');
        }
        assertValidBreakChange(work_date,ps,items);
        if(!bs.length)continue;
        bundled.add(key);
        const old=ps.filter(p=>p.kind==='break_start'||p.kind==='break_end');
        const reset=bs.every(p=>p.minute===-1);
        const next=reset?[]:bs;
        const remain=[...old];
        const reason=items.find(c=>c.kind==='break_start'||c.kind==='break_end')!.reason;
        const [st]=await tx<{store_id:number|null}[]>`select store_id from staff where id=${staff_id}`;
        for(const p of next){
          const i=remain.findIndex(q=>q.kind===p.kind&&q.minute===p.minute);
          if(i>=0){remain.splice(i,1);continue;}
          await tx`insert into punches(staff_id,store_id,work_date,kind,minute,via,correction_reason)
            values(${staff_id},${st?.store_id??null},${work_date},${p.kind},${p.minute},'correction',${reason})`;
        }
        for(const p of remain)await tx`update punches set voided=true,correction_reason=${reason} where id=${p.id}`;
      }
    }
    for (const c of cs) {
      if (!approve) continue;
      if ((c.kind==='break_start'||c.kind==='break_end')&&bundled.has(`${c.staff_id}|${c.work_date}`))continue;
      // 同じ種類の打刻がその日にあれば最初の1件を直す（修正前の時刻は残す）。なければ追加する。
      // minute が -1 は「取り消し」：その種類の打刻を無効にする（消さずに残す）
      if (c.minute === -1) {
        await tx`update punches set voided = true, correction_reason = ${c.reason} where staff_id = ${c.staff_id} and work_date = ${c.work_date} and kind = ${c.kind} and not voided`;
        continue;
      }
      const [p] = await tx<{ id: number; minute: number; original_minute: number | null }[]>`
        select id, minute, original_minute from punches where staff_id = ${c.staff_id} and work_date = ${c.work_date} and kind = ${c.kind} and not voided
        order by minute limit 1`;
      if (p) {
        await tx`update punches set minute = ${c.minute}, original_minute = coalesce(original_minute, ${p.minute}), correction_reason = ${c.reason} where id = ${p.id}`;
      } else {
        const [st] = await tx<{ store_id: number | null }[]>`select store_id from staff where id = ${c.staff_id}`;
        await tx`insert into punches (staff_id, store_id, work_date, kind, minute, via, correction_reason)
          values (${c.staff_id}, ${st?.store_id ?? null}, ${c.work_date}, ${c.kind}, ${c.minute}, 'correction', ${c.reason})`;
      }
    }
    const got = cs.map((c) => Number(c.id));
    await tx`update correction_requests set status = ${approve ? 'approved' : 'rejected'}, decided_by = ${actorId}, decided_at = now() where id = any(${got}::bigint[])`;
    return got;
  });
  for (const id of done) await audit(actorId, approve ? 'correction_approved' : 'correction_rejected', { id });
  return done.length;
}

/** 1件だけ承認・却下する。ほかの人が先に処理していたときは false */
export async function decideCorrection(actorId: number, id: number, approve: boolean): Promise<boolean> {
  return (await decideCorrections(actorId, [id], approve)) > 0;
}

// ---------------- シフト ----------------
export interface ShiftCell { staff_id: number; work_date: string; start_min: number; end_min: number; parts?: Part[] | null }

// 分割シフトの列（parts）は db/update-2026-11-17-shifts.sql で足す。足す前でも画面が壊れないよう、
// 読むときは to_jsonb(行)->'parts'（列がなければ null）、書くときは列があるときだけ書く。
const partsCol = new Map<string, { ok: boolean; at: number }>();
export async function colsReady(key: string, tables: string[], column = 'parts'): Promise<boolean> {
  const c = partsCol.get(key);
  if (c && (c.ok || Date.now() - c.at < 60_000)) return c.ok;
  let ok = false;
  try {
    const [r] = await sql<{ n: number }[]>`select count(*)::int as n from information_schema.columns
      where table_schema = current_schema() and table_name = any(${tables}::text[]) and column_name = ${column}`;
    ok = r.n === tables.length;
  } catch { ok = false; }
  partsCol.set(key, { ok, at: Date.now() });
  return ok;
}
/** シフトの時間帯の列（db/update-2026-11-17-shifts.sql） */
export const partsReady = () => colsReady('shifts', ['shifts', 'published_shifts']);
/** シフト希望の時間帯の列（db/update-2026-11-17-hopes.sql） */
export const hopePartsReady = () => colsReady('hopes', ['shift_hopes']);
/** データベースから読んだ parts を整える（壊れた値は続いたシフトとして扱う） */
export const readParts = (v: unknown): Part[] | null => {
  // 文字列で入ってしまった値（'[[525,615]]'）も読めるようにする
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } }
  const c = cleanParts(v); return c === 'bad' ? null : c;
};
const withParts = <T extends { parts?: unknown }>(rows: T[]) => rows.map((r) => ({ ...r, parts: readParts(r.parts) }));

export async function monthBundle(storeId: number, year: number, month: number, view: 'shifts' | 'hopes' = 'shifts') {
  const from = ymd(year, month, 1), to = ymd(year, month, daysInMonth(year, month));
  const [[period], staff] = await Promise.all([
    sql<{ id: number; status: 'draft' | 'published' | 'changed'; hope_open: string | null; hope_deadline: string | null; published_at: Date | null }[]>`
      select id, status, hope_open, hope_deadline, published_at from shift_periods where store_id = ${storeId} and year = ${year} and month = ${month}`,
    listStaff({ storeId }),
  ]);
  const ids = staff.map((s) => s.id);
  const [drafts, hopes, subs, budgets, rates, mw] = await Promise.all([
    view === 'shifts' ? sql<ShiftCell[]>`select staff_id, work_date, start_min, end_min, to_jsonb(s)->'parts' as parts from shifts s where store_id = ${storeId} and work_date between ${from} and ${to}`.then(withParts) : Promise.resolve([] as ShiftCell[]),
    ids.length ? sql<ShiftCell[]>`select staff_id, work_date, start_min, end_min, to_jsonb(h)->'parts' as parts from shift_hopes h where staff_id = any(${ids}) and work_date between ${from} and ${to}`.then(withParts) : Promise.resolve([] as ShiftCell[]),
    ids.length ? sql<{ staff_id: number; submitted_at: Date }[]>`select staff_id, submitted_at from hope_submissions where staff_id = any(${ids}) and year = ${year} and month = ${month}` : Promise.resolve([]),
    view === 'shifts' ? sql<{ work_date: string; amount: number }[]>`select work_date, amount from daily_budgets where store_id = ${storeId} and work_date between ${from} and ${to}` : Promise.resolve([]),
    view === 'shifts' ? ratesFor(ids) : Promise.resolve(new Map<number, WageRate[]>()),
    view === 'shifts' ? minWages() : Promise.resolve([]),
  ]);
  return { from, to, period: period ?? null, staff, drafts, hopes, subs, budgets, rates: Object.fromEntries(rates), minWages: mw };
}

export async function ensurePeriod(storeId: number, year: number, month: number) {
  const [p] = await sql<{ id: number; status: string }[]>`
    insert into shift_periods (store_id, year, month) values (${storeId}, ${year}, ${month})
    on conflict (store_id, year, month) do update set store_id = excluded.store_id returning id, status`;
  return p;
}

/**
 * シフトを1マス直す。その月をもう公開しているときは、公開中のシフトにもすぐ反映する（「変更を公開」を押さなくてよい）。
 * 戻り値 live：公開中のシフトに反映したか（本人に知らせる）
 */
export async function upsertShift(actorId: number, c: { storeId: number; staffId: number; date: string; start: number; end: number; parts?: Part[] | null } | { storeId: number; staffId: number; date: string; delete: true }): Promise<{ live: boolean }> {
  const [y, m] = c.date.split('-').map(Number);
  const p = await ensurePeriod(c.storeId, y, m);
  if (p.status !== 'draft') {
    const withP = await partsReady();
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(${LOCK.month}, ${monthKey(c.storeId, y, m)})`;
      for (const t of ['shifts', 'published_shifts'] as const) {
        await tx`delete from ${tx(t)} where staff_id = ${c.staffId} and work_date = ${c.date}`;
        if ('delete' in c) continue;
        const parts = c.parts && c.parts.length ? JSON.stringify(c.parts) : null;
        if (withP) await tx`insert into ${tx(t)} (staff_id, work_date, store_id, start_min, end_min, parts) values (${c.staffId}, ${c.date}, ${c.storeId}, ${c.start}, ${c.end}, (${parts}::text)::jsonb)`;
        else await tx`insert into ${tx(t)} (staff_id, work_date, store_id, start_min, end_min) values (${c.staffId}, ${c.date}, ${c.storeId}, ${c.start}, ${c.end})`;
      }
    });
    await audit(actorId, 'shift_edit_live', c);
    return { live: true };
  }
  if ('delete' in c) await sql`delete from shifts where staff_id = ${c.staffId} and work_date = ${c.date}`;
  else if (await partsReady()) {
    // 時間帯（スマレジの時間どおり）を残すのは、時間帯をそのまま渡されたときだけ。時間を変えたらアプリの決まり（休憩を自動で引く）
    const parts = c.parts && c.parts.length ? c.parts : null;
    await sql`insert into shifts (staff_id, work_date, store_id, start_min, end_min, parts) values (${c.staffId}, ${c.date}, ${c.storeId}, ${c.start}, ${c.end}, (${parts ? JSON.stringify(parts) : null}::text)::jsonb)
      on conflict (staff_id, work_date) do update set store_id = excluded.store_id, start_min = excluded.start_min, end_min = excluded.end_min, parts = excluded.parts, updated_at = now()`;
  } else await sql`insert into shifts (staff_id, work_date, store_id, start_min, end_min) values (${c.staffId}, ${c.date}, ${c.storeId}, ${c.start}, ${c.end})
      on conflict (staff_id, work_date) do update set store_id = excluded.store_id, start_min = excluded.start_min, end_min = excluded.end_min, updated_at = now()`;
  await audit(actorId, 'shift_edit', c);
  return { live: false };
}

/** 一括追加は1トランザクション。既存シフトは店舗をまたいでも上書きしない。 */
export async function addEmptyShifts(actorId: number, c: BulkShift): Promise<{ ok: true; live: boolean } | { ok: false; error: string }> {
  const [y, m] = c.dates[0].split('-').map(Number);
  const occupied = new Error('選択した日に登録済みのシフトがあります。すべて未変更です。画面を更新して選び直してください。');
  const invalidStaff = new Error('スタッフまたは店舗が変更されました。画面を更新してください。');
  try {
    const live = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(${LOCK.month}, ${monthKey(c.storeId, y, m)})`;
      const [staff] = await tx`select id from staff where id = ${c.staffId} and store_id = ${c.storeId} and active for update`;
      const [store] = await tx`select id from stores where id = ${c.storeId} and active`;
      if (!staff || !store) throw invalidStaff;
      const [period] = await tx<{ status: string }[]>`insert into shift_periods (store_id, year, month) values (${c.storeId}, ${y}, ${m})
        on conflict (store_id, year, month) do update set store_id = excluded.store_id returning status`;
      const live = period.status !== 'draft';
      // 下書きだけでなく公開版も確認。別店舗で登録済みの日も保護する。
      for (const date of c.dates) {
        const existing = await tx`select staff_id from shifts where staff_id = ${c.staffId} and work_date = ${date}
          union all select staff_id from published_shifts where staff_id = ${c.staffId} and work_date = ${date}`;
        if (existing.length) throw occupied;
        for (const t of live ? ['shifts', 'published_shifts'] : ['shifts']) {
          const inserted = await tx`insert into ${tx(t)} (staff_id, work_date, store_id, start_min, end_min)
            values (${c.staffId}, ${date}, ${c.storeId}, ${c.start}, ${c.end})
            on conflict (staff_id, work_date) do nothing returning staff_id`;
          if (!inserted.length) throw occupied;
        }
      }
      await tx`insert into audit_log (actor_id, action, detail) values (${actorId}, 'shift_bulk_add', ${tx.json({ ...c, live })})`;
      return live;
    });
    return { ok: true, live };
  } catch (e) {
    if (e === occupied) return { ok: false, error: occupied.message };
    if (e === invalidStaff) return { ok: false, error: invalidStaff.message };
    throw e;
  }
}

export async function publishMonth(actorId: number, storeId: number, year: number, month: number) {
  const from = ymd(year, month, 1), to = ymd(year, month, daysInMonth(year, month));
  await ensurePeriod(storeId, year, month);
  const withP = await partsReady();
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK.month}, ${monthKey(storeId, year, month)})`; // 2人が同時に公開しても順番に
    await tx`delete from published_shifts where store_id = ${storeId} and work_date between ${from} and ${to}`;
    if (withP) await tx`insert into published_shifts (staff_id, work_date, store_id, start_min, end_min, parts)
      select staff_id, work_date, store_id, start_min, end_min, parts from shifts where store_id = ${storeId} and work_date between ${from} and ${to}`;
    else await tx`insert into published_shifts (staff_id, work_date, store_id, start_min, end_min)
      select staff_id, work_date, store_id, start_min, end_min from shifts where store_id = ${storeId} and work_date between ${from} and ${to}`;
    await tx`update shift_periods set status = 'published', published_at = now() where store_id = ${storeId} and year = ${year} and month = ${month}`;
  });
  await audit(actorId, 'shift_publish', { storeId, year, month });
}

/** 公開済みシフト（スタッフ向け）。店舗をまたいで本人分を取りたいときは storeId を省略 */
export async function publishedShifts(from: string, to: string, opts: { storeId?: number; staffId?: number } = {}) {
  return sql<(ShiftCell & { store_id: number })[]>`select staff_id, work_date, store_id, start_min, end_min, to_jsonb(p)->'parts' as parts from published_shifts p
    where work_date between ${from} and ${to}
      and (${opts.storeId ?? null}::int is null or store_id = ${opts.storeId ?? null})
      and (${opts.staffId ?? null}::int is null or staff_id = ${opts.staffId ?? null})
    order by work_date, start_min`.then(withParts);
}

// ---------------- 管理者による勤怠の直接修正 ----------------
/** その日の打刻を、指定した内容にそろえる（変えた打刻は修正前の時刻を残し、消した打刻は無効にする。記録は消さない） */
export async function replaceDayPunches(actorId: number, staffId: number, date: string, items: { id?: number | null; kind: PunchKind; minute: number }[], reason: string, confirmProvisional = false) {
  let before: { id: number; kind: PunchKind; minute: number; via?: string; original_minute?: number | null }[] = [];
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK.punch}, ${staffId})`;
    // 順番が来てから、今の打刻を読む（直している間にスタッフが打刻しても食い違わないように）
    before = (await tx<{ id: string | number; kind: PunchKind; minute: number; via: string; original_minute: number | null }[]>`
      select id, kind, minute, via, original_minute from punches where staff_id = ${staffId} and work_date = ${date} and not voided order by minute, id`).map((p) => ({ ...p, id: Number(p.id) }));
    const [st] = await tx<{ store_id: number | null }[]>`select store_id from staff where id = ${staffId}`;
    const keep = new Set(items.filter((i) => i.id).map((i) => Number(i.id)));
    for (const p of before) {
      if (!keep.has(p.id)) await tx`update punches set voided = true, correction_reason = ${reason} where id = ${p.id}`;
    }
    for (const it of items) {
      const old = it.id ? before.find((p) => p.id === Number(it.id)) : undefined;
      if (old) {
        if (old.kind !== it.kind || old.minute !== it.minute || (confirmProvisional && isProvisionalOut(old))) {
          await tx`update punches set kind = ${it.kind}, minute = ${it.minute}, original_minute = coalesce(original_minute, ${old.minute}), correction_reason = ${reason} where id = ${old.id}`;
        }
      } else {
        await tx`insert into punches (staff_id, store_id, work_date, kind, minute, via, correction_reason)
          values (${staffId}, ${st?.store_id ?? null}, ${date}, ${it.kind}, ${it.minute}, 'admin', ${reason})`;
      }
    }
  });
  // 同じ日の本人からの修正申請のうち、直した結果に同じ種類・同じ時刻の打刻があるものは「承認」にする（二重に対応しないように）
  const resolved = await sql<{ id: number }[]>`update correction_requests c set status = 'approved', decided_by = ${actorId}, decided_at = now()
    where c.staff_id = ${staffId} and c.work_date = ${date} and c.status = 'pending'
      and (
        (c.minute >= 0 and exists (select 1 from punches p where p.staff_id = c.staff_id and p.work_date = c.work_date and not p.voided and p.kind = c.kind and p.minute = c.minute))
        or (c.minute = -1 and not exists (select 1 from punches p where p.staff_id = c.staff_id and p.work_date = c.work_date and not p.voided and p.kind = c.kind)))
    returning c.id`;
  await audit(actorId, 'punches_edited', { staffId, date, reason, before: before.map((p) => [p.kind, p.minute]), after: items.map((i) => [i.kind, i.minute]), resolvedRequests: resolved.map((r) => Number(r.id)) });
  return { resolved: resolved.length };
}

/** 対象日が本当に空いている場合のみ全件まとめて新規登録。既存の申請・取消履歴も保護。 */
export async function addAttendanceBulk(actorId:number, c:ValidBulkAttendance):Promise<{ok:true}|{ok:false;error:string}>{
  return sql.begin(async tx=>{
    const ids=[...new Set(c.targets.map(t=>t.staffId))].sort((a,b)=>a-b);
    for(const id of ids)await tx`select pg_advisory_xact_lock(${LOCK.punch}, ${id})`;
    const [store]=await tx`select id from stores where id=${c.storeId} and active`;
    const staff=await tx`select id from staff where id=any(${ids}::int[]) and store_id=${c.storeId} and active for update`;
    if(!store||staff.length!==ids.length)return {ok:false,error:'所属店舗・スタッフの登録状態が変わりました。全件未変更です。'};
    const now=jstParts(),[year,month]=now.date.split('-').map(Number);
    if(c.targets.some(t=>t.date.slice(0,7)!==now.date.slice(0,7)||t.date>=now.date))return {ok:false,error:'対象月または日付が変わりました。全件未変更です。'};
    const slips=await tx`select id from payslips where work_year=${year} and work_month=${month} limit 1`;
    if(slips.length)return {ok:false,error:'給与明細が登録済みの月です。一括登録できません。全件未変更です。'};
    const values:{staffId:number;date:string;punches:Punch[]}[]=[];
    for(const t of c.targets){
      const history=await tx`select 1 from punches where staff_id=${t.staffId} and work_date=${t.date}
        union all select 1 from correction_requests where staff_id=${t.staffId} and work_date=${t.date} limit 1`;
      if(history.length)return {ok:false,error:`${t.date} に既存の打刻または修正申請があります。全件未変更です。画面を更新してください。`};
      const p=attendancePunches(t.date,c.input);
      if(!p)return {ok:false,error:'勤務時間・休憩が正しくありません。全件未変更です。'};
      if(c.input.end>=1440&&addDays(t.date,1)===now.date&&c.input.end-1440>now.minute)return{ok:false,error:'まだ退勤時刻に達していません。全件未変更です。'};
      const prev=addDays(t.date,-1), next=addDays(t.date,1);
      const adjacent=await tx`select id from punches where staff_id=${t.staffId} and not voided and
        ((work_date=${prev} and minute>=${1440+c.input.start}) or (work_date=${next} and minute<=${c.input.end-1440})) limit 1`;
      if(adjacent.length||(c.input.end-1440>=c.input.start&&c.targets.some(x=>x.staffId===t.staffId&&x.date===next)))
        return {ok:false,error:'日付をまたぐ勤務時間が重複しています。全件未変更です。'};
      values.push({...t,punches:p});
    }
    for(const t of values)for(const p of t.punches)await tx`insert into punches (staff_id,store_id,work_date,kind,minute,via,correction_reason)
      values(${t.staffId},${c.storeId},${t.date},${p.kind},${p.minute},'admin',${c.input.reason})`;
    await tx`insert into audit_log(actor_id,action,detail) values(${actorId},'attendance_bulk_add',${tx.json({storeId:c.storeId,reason:c.input.reason,breakMode:c.input.breakMode,targets:values.map(t=>({staffId:t.staffId,date:t.date,punches:t.punches.map(p=>({kind:p.kind,minute:p.minute}))}))})})`;
    return {ok:true};
  });
}

// ---------------- いま出勤している人（全員が見られる） ----------------
export interface NowBoard {
  asOf: string; // HH:MM
  working: { id: number; name: string; state: 'working' | 'break'; since: number; planEnd: number | null }[];
  upcoming: { id: number; name: string; start: number; end: number }[];
  notYet: { id: number; name: string; start: number; end: number }[]; // 予定の時間を過ぎたが打刻がない
  done: number; // 今日すでに退勤した人数
}
export async function whoIsWorking(storeId?: number | null, reads?: { staff: StaffRow[]; punches: PunchRow[]; now: ReturnType<typeof jstParts> }): Promise<NowBoard> {
  const t = reads?.now ?? jstParts();
  const prev = addDays(t.date, -1);
  const [staff, punches, plans] = await Promise.all([
    reads ? Promise.resolve(reads.staff.filter(s => s.active).sort((a,b) => a.sort - b.sort || a.id - b.id)) : sql<{ id: number; name: string; store_id: number | null; sort: number }[]>`select id, name, store_id, sort from staff where active order by sort, id`,
    reads ? Promise.resolve(reads.punches.filter(p => p.work_date >= prev && p.work_date <= t.date)) : punchesBetween(prev, t.date),
    publishedShifts(prev, t.date),
  ]);
  const working: NowBoard['working'] = [];
  const upcoming: NowBoard['upcoming'] = [];
  const notYet: NowBoard['notYet'] = [];
  let done = 0;
  for (const s of staff) {
    if (storeId && s.store_id && s.store_id !== storeId) continue;
    const mine = punches.filter((p) => p.staff_id === s.id);
    const pp = mine.filter((p) => p.work_date === prev), tp = mine.filter((p) => p.work_date === t.date);
    // 5時より前で、前日の勤務が終わっていなければ前日の続き（日付をまたぐ勤務）
    const d = decideWorkDay(t, prev, pp.length ? pp[pp.length - 1].kind : 'none');
    const day = d.date === prev ? pp : tp;
    const plan = plans.find((x) => x.staff_id === s.id && x.work_date === d.date) ?? null;
    const last = day[day.length - 1];
    if (last && last.kind !== 'out') {
      const lastIn = [...day].reverse().find((p) => p.kind === 'in');
      working.push({ id: s.id, name: s.name, state: last.kind === 'break_start' ? 'break' : 'working', since: lastIn?.minute ?? day[0].minute, planEnd: plan?.end_min ?? null });
    } else if (last) {
      if (d.date === t.date) done++;
    } else {
      const p = plans.find((x) => x.staff_id === s.id && x.work_date === t.date);
      if (p && p.start_min > t.minute) upcoming.push({ id: s.id, name: s.name, start: p.start_min, end: p.end_min });
      else if (p && p.end_min > t.minute) notYet.push({ id: s.id, name: s.name, start: p.start_min, end: p.end_min });
    }
  }
  working.sort((a, b) => a.since - b.since);
  upcoming.sort((a, b) => a.start - b.start);
  notYet.sort((a, b) => a.start - b.start);
  return { asOf: `${Math.floor(t.minute / 60)}:${String(t.minute % 60).padStart(2, '0')}`, working, upcoming, notYet, done };
}
