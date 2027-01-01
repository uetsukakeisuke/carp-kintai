'use server';
import {automatedStore,monthlyPeriod} from '@/lib/monthly-shift';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import {
  login, logout, changePin, requireUser, requireManager, resetPin, verifyPin, currentTerminal, enableTerminal, disableTerminal,
  hashPin, INITIAL_PIN, isManager, punchCodeOk, currentUser, requireAdmin,
} from '@/lib/auth';
import { sql, audit } from '@/lib/db';
import { recordPunch, resolveWorkDay, InvalidBreakRequest, punchesBetween, publishedShifts, decideCorrections, requestCorrections, upsertShift, addEmptyShifts, publishMonth, minWages, replaceDayPunches, addAttendanceBulk, listStores, hopePartsReady, LOCK } from '@/lib/data';
import { pairedBreaks, validateBreakPairs } from '@/lib/break-duration';
import { unresolvedPriorPunches } from '@/lib/prior-punch-data';
import { shiftDeviation, deviationText } from '@/lib/shift-deviation';
import { reqLabels } from '@/components/PunchLog';
import { minWageAt, wageAt, canPunch, autoBreakDay, nightWarningAt, NIGHT_WORK_WARNING, type PunchKind } from '@/lib/calc';
import { cleanParts, type Part } from '@/lib/shift-parts';
import { validateBulkShift } from '@/lib/shift-bulk';
import { validateAttendanceBulk, type AttendanceTarget, type AttendanceInput } from '@/lib/attendance-bulk';
import { previewImport, applyImport, MAX_FILE as MAX_IMPORT_FILE, type ImportPreview } from '@/lib/shift-import-data';
import { daysInMonth, ymd, jstParts, dateLabel, hm } from '@/lib/time';
import { importPayslipFiles, assignPayslips, rotateImportSecret, setSlipPin, unlockSlips, lockSlips, resetSlipPin } from '@/lib/payslips';
import { rotateLedgerSecret, setLedgerSheet, sheetIdOf } from '@/lib/ledger';
import { newCalToken, dropCalToken } from '@/lib/calendar';
import { createApiKey, revokeApiKey, isScope } from '@/lib/apikeys';
import { autoDraft, undoAutoDraft, saveForecastParams } from '@/lib/forecast-data';
import { readParams, type Window as DraftWindow, type DraftDay } from '@/lib/forecast';
import { addFiles, deleteFile, MAX_FILES } from '@/lib/task-files';
import { addTask, cleanTask, deleteTask, isDate as isDay, moveTasks, setTaskDone, setTaskProgress, updateTask, type TaskInput } from '@/lib/tasks';
import { hopeNoticeReady } from '@/lib/hope-notice';
import { queueTestMail, notifyLater, notifyKeys, notifyReady, saveSubscription, deleteSubscription, sendNow, newWebhookSecret, NEED_NOTIFY_SQL } from '@/lib/notify';
import { createSlots, updateSlot, deleteSlots, moveMyShift, slotsReady, markNoticesSeen, NEED_SLOTS_SQL } from '@/lib/slots';
import { cleanFooter, cleanItem, cleanTravel, isYm } from '@/lib/expenses';
import { addItem, addItems, deleteItem, deleteTravel, rotateExpenseSecret, saveFooter, saveTravel, updateItem } from '@/lib/expenses-data';

type Result = { ok: true; message?: string; id?: number } | { ok: false; error: string };
const KINDS: PunchKind[] = ['in', 'break_start', 'break_end', 'out'];
const PUNCH_LABEL: Record<PunchKind, string> = { in: '出勤', break_start: '休憩開始', break_end: '休憩終了', out: '退勤' };
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isMin = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 1800;

// ---------- ログイン ----------
export async function loginAction(staffId: number, pin: string | null): Promise<Result & { needPin?: boolean }> {
  const r = await login(Number(staffId), pin === null ? null : String(pin));
  if (!r.ok) return r;
  redirect('/');
}
export async function logoutAction() {
  await logout();
  redirect('/login');
}
export async function changePinAction(current: string, next: string): Promise<Result> {
  const u = await requireUser({ allowMustChange: true });
  const r = await changePin(u.id, String(current), String(next));
  if (!r.ok) return { ok: false, error: r.error! };
  redirect('/');
}

// ---------- 打刻 ----------
function punchMessage(kind: PunchKind, minute: number) {
  const h = Math.floor(minute / 60), m = String(minute % 60).padStart(2, '0');
  return `${PUNCH_LABEL[kind]} ${h}:${m} を記録しました` + (nightWarningAt(minute) ? `。 ${NIGHT_WORK_WARNING}` : '');
}
const CODE_ERR = '打刻コードが違います。もう一度入力してください。';
// 顔の確認は端末の中で行い、結果だけを受け取る
type FaceIn = { r?: string; dist?: number; photo?: unknown } | undefined;
const FACE_VALUES = ['ok', 'mismatch', 'skipped', 'registered', 'reregistered', 'file'];
function faceOf(f: FaceIn): { face: string; distance: number | null } | null {
  if (!f || !FACE_VALUES.includes(String(f.r))) return null;
  const d = Number(f.dist);
  return { face: String(f.r), distance: Number.isFinite(d) && d >= 0 && d < 10 ? Math.round(d * 1000) / 1000 : null };
}
function faceNote(f: { face: string } | null) {
  if (!f) return '';
  return ({ ok: '（本人確認OK）', registered: '（この端末に顔を登録しました）', mismatch: '（顔が一致しなかったため、店長の確認待ちになります）',
    skipped: '（顔なしのため、店長の確認待ちになります）', reregistered: '（顔を登録し直しました。店長の確認待ちになります）',
    file: '（画像ファイルで確認したため、店長の確認待ちになります）' } as Record<string, string>)[f.face] ?? '';
}
/** 打刻コードだけ先に確かめる（顔の撮影の前に） */
export async function checkPunchCodeAction(code: string): Promise<Result> {
  const [u, t] = await Promise.all([currentUser(), currentTerminal()]);
  if (!u && !t) return { ok: false, error: 'ログインしてください' };
  return punchCodeOk(code) ? { ok: true } : { ok: false, error: CODE_ERR };
}
// 打刻保存後の警告。通知・シフト読込に失敗しても保存済みの打刻を失敗と扱わない。
async function workDeviationNote(staffId:number,date:string,minute:number) {
  try {
    const [ps,plans]=await Promise.all([punchesBetween(date,date,staffId),publishedShifts(date,date,{staffId})]);
    const plan=plans[0];
    const x=shiftDeviation(ps,date,plan?{start:plan.start_min,end:plan.end_min,parts:plan.parts}:null,minute);
    const note=(x.reason==='none'?'':`。${deviationText(x)}：実際の打刻を記録しました`) + (x.report==='required'?'。実働8時間超：勤務報告書の提出が必要です':x.report==='possible'?'。8時間超の可能性：実際の休憩・退勤を確認してください':'');
    if(x.reason!=='none' || x.report!=='none') {
      notifyLater({kind:'work_limit',key:`shift-deviation-mgr:${staffId}:${date}:${x.reason}:${x.report}`,title:'シフト外・超過勤務の確認',body:`スタッフ番号 ${staffId}、${date}${note}`,url:`/manage/attendance?d=${date}`,to:{managers:true}});
    }
    return note;
  } catch { return '。打刻は保存済みです。シフトとの照合は確認待ちです'; }
}
async function priorPunchNote(staffId:number,date:string){
  try{
    const issues=await unresolvedPriorPunches(staffId,date);
    const n=issues.filter(x=>!x.pending).length;
    return n?`。過去の未解決打刻が${n}日分あります。勤怠カレンダーから修正申請してください`:'';
  }catch{return '。過去の打刻は確認できませんでした。今回の打刻は保存済みです';}
}
export async function punchAction(kind: PunchKind, code: string, face?: FaceIn): Promise<Result> {
  const u = await requireUser();
  if (!KINDS.includes(kind)) return { ok: false, error: '打刻の種類が正しくありません' };
  const f = faceOf(face);
  // 退勤と、カメラで本人と確認できた打刻は、打刻コード不要
  if (kind !== 'out' && f?.face !== 'ok' && !punchCodeOk(code)) return { ok: false, error: CODE_ERR };
  const r = await recordPunch(u.id, kind, 'mobile', f, face?.photo);
  revalidatePath('/me');
  return r.ok ? { ok: true, message: punchMessage(kind, r.minute) + faceNote(f) + (r.photoSaved===true ? '（確認写真を保存しました）' : r.photoSaved===false ? '（打刻は記録済み・写真は保存できませんでした）' : '') + (r.replacedProvisional ? '。8時間の勤務上限で仮退勤処理されていました。今回の実際の退勤を記録しました' : '') + (await Promise.all([workDeviationNote(u.id,r.date,r.minute),priorPunchNote(u.id,r.date)])).join('') } : r;
}

/** 店舗端末：その人の今日の状態を返す（打刻コードは、退勤以外を押したときに確かめる） */
export async function terminalStateAction(staffId: number) {
  const t = await currentTerminal();
  if (!t) return { ok: false as const, error: 'この端末は店舗端末として設定されていません' };
  const day = await resolveWorkDay(Number(staffId));
  return { ok: true as const, date: day.date, punches: day.punches.map((p) => ({ kind: p.kind, minute: p.minute, via: p.via, original_minute: p.original_minute })) };
}
export async function terminalPunchAction(staffId: number, code: string, kind: PunchKind, face?: FaceIn): Promise<Result> {
  const t = await currentTerminal();
  if (!t) return { ok: false, error: 'この端末は店舗端末として設定されていません' };
  if (!KINDS.includes(kind)) return { ok: false, error: '打刻の種類が正しくありません' };
  const f = faceOf(face);
  // 退勤と、顔パスで本人と確認できた打刻は、打刻コード不要。登録し直した人は登録のときにコードを確かめ済み（店長の確認待ちになる）
  if (kind !== 'out' && f?.face !== 'ok' && f?.face !== 'reregistered' && !punchCodeOk(code)) return { ok: false, error: CODE_ERR };
  const [s] = await sql<{ id: number }[]>`select id from staff where id = ${Number(staffId)} and active`;
  if (!s) return { ok: false, error: 'このスタッフは利用できません' };
  const r = await recordPunch(Number(staffId), kind, 'terminal', f, face?.photo);
  return r.ok ? { ok: true, message: punchMessage(kind, r.minute) + faceNote(f) + (r.photoSaved===true ? '（確認写真を保存しました）' : r.photoSaved===false ? '（打刻は記録済み・写真は保存できませんでした）' : '') + (r.replacedProvisional ? '。8時間の勤務上限で仮退勤処理されていました。今回の実際の退勤を記録しました' : '') + (await Promise.all([workDeviationNote(Number(staffId),r.date,r.minute),priorPunchNote(Number(staffId),r.date)])).join('') } : r;
}

/** 打刻の修正を申請する。出勤・休憩開始・休憩終了・退勤を1回でまとめて申請できる */
export async function requestCorrectionAction(date: string, rawItems: { kind: PunchKind; minute: number }[], reason: string): Promise<Result> {
  const u = await requireUser();
  if (!isDate(date) || !Array.isArray(rawItems)) return { ok: false, error: '入力内容を確認してください' };
  const items = rawItems.map((x) => ({ kind: x?.kind, minute: Number(x?.minute) }));
  // minute が -1 の打刻は「取り消す」（押し間違えた休憩開始など）
  if (!items.length) return { ok: false, error: '直す打刻を1つ以上選んでください' };
  if (items.length > (autoBreakDay(date) ? 20 : KINDS.length) || items.some((x) => !KINDS.includes(x.kind) || !(isMin(x.minute) || x.minute === -1))) return { ok: false, error: '入力内容を確認してください' };
  const uniqueKinds=autoBreakDay(date)?items.filter(x=>x.kind==='in'||x.kind==='out'):items;
  if (new Set(uniqueKinds.map((x) => x.kind)).size !== uniqueKinds.length) return { ok: false, error: '同じ打刻が2つ含まれています' };
  // 順番（出勤 → 休憩開始 → 休憩終了 → 退勤）がおかしくても申請は受け付ける。店長が見て承認・却下する
  const ord = [...items].sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  if (!String(reason).trim()) return { ok: false, error: '理由を入力してください' };
  if (date > jstParts().date) return { ok: false, error: '未来の日付は申請できません' };
  try { await requestCorrections(u.id, date, ord, String(reason).trim().slice(0, 200)); }
  catch(e) { if(e instanceof InvalidBreakRequest)return {ok:false,error:e.message}; throw e; }
  notifyLater({
    kind: 'correction_request', title: '打刻の修正申請が届きました',
    body: `${u.name}さん ${dateLabel(date)}（${reqLabels(ord, date).map(([a, b]) => `${a} ${b}`).join('・')}）`, url: '/manage/attendance', to: { managers: true },
    data: { staffId: u.id, date, count: ord.length },
  });
  revalidatePath('/me');
  revalidatePath('/manage/attendance');
  return { ok: true, message: `${reqLabels(ord, date).map(([a, b]) => a + (b === '取り消し' ? 'の取り消し' : '')).join('・')}の修正を申請しました。店長の承認待ちです` };
}

// ---------- シフト希望 ----------
export async function saveHopesAction(year: number, month: number, days: { date: string; start: number; end: number; parts?: unknown }[], submit: boolean): Promise<Result> {
  const u = await requireUser();
  const from = ymd(year, month, 1), to = ymd(year, month, daysInMonth(year, month));
  const [raw] = await sql<{ hope_open: string | null; hope_deadline: string | null }[]>`
    select hope_open, hope_deadline from shift_periods where store_id = ${u.store_id ?? 0} and year = ${year} and month = ${month}`;
  const auto=automatedStore(u.store_id)?monthlyPeriod(year,month):null;
  const p={hope_open:raw?.hope_open??auto?.open??null,hope_deadline:raw?.hope_deadline??auto?.deadline??null};
  const today = jstParts().date;
  if (p?.hope_open && today < p.hope_open) return { ok: false, error: `${month}月分の受付は${Number(p.hope_open.slice(5, 7))}月${Number(p.hope_open.slice(8))}日からです` };
  if (p?.hope_deadline && today > p.hope_deadline) return { ok: false, error: '締切を過ぎています。変更は店長に相談してください' };
  const rows: { date: string; start: number; end: number; parts: Part[] | null }[] = [];
  for (const d of days) {
    if (!isDate(d.date) || d.date < from || d.date > to) return { ok: false, error: '入力内容を確認してください' };
    // 授業のコマで選んだ日は、時間帯（parts）で持つ。開始・終了は最初と最後のコマ
    const ps = cleanParts(d.parts ?? null);
    if (ps === 'bad') return { ok: false, error: `${Number(d.date.slice(8))}日：コマを選び直してください` };
    if (ps) { rows.push({ date: d.date, start: ps[0][0], end: ps[ps.length - 1][1], parts: ps }); continue; }
    if (!isMin(d.start) || !isMin(d.end)) return { ok: false, error: '入力内容を確認してください' };
    if (d.end <= d.start) return { ok: false, error: `${Number(d.date.slice(8))}日：終了時刻を開始時刻より後にしてください` };
    rows.push({ date: d.date, start: d.start, end: d.end, parts: null });
  }
  const withParts = await hopePartsReady();
  if (!withParts && rows.some((r) => r.parts)) return { ok: false, error: '授業のコマで選ぶための準備がまだです。店長に知らせてください（データベースの更新が必要です）' };
  await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK.hopes}, ${u.id})`; // 同じ人が2つの画面から同時に提出しても順番に
    await tx`delete from shift_hopes where staff_id = ${u.id} and work_date between ${from} and ${to}`;
    for (const d of rows) {
      if (withParts) await tx`insert into shift_hopes (staff_id, work_date, start_min, end_min, parts) values (${u.id}, ${d.date}, ${d.start}, ${d.end}, (${d.parts ? JSON.stringify(d.parts) : null}::text)::jsonb)`;
      else await tx`insert into shift_hopes (staff_id, work_date, start_min, end_min) values (${u.id}, ${d.date}, ${d.start}, ${d.end})`;
    }
    if (submit) await tx`insert into hope_submissions (staff_id, year, month) values (${u.id}, ${year}, ${month})
      on conflict (staff_id, year, month) do update set submitted_at = now()`;
  });
  revalidatePath('/me/hopes');
  return { ok: true, message: submit ? '希望を提出しました' : '保存しました' };
}

// ---------- シフト作成（店長） ----------
export async function saveShiftAction(storeId: number, staffId: number, date: string, start: number, end: number, parts?: unknown): Promise<Result> {
  const u = await requireManager();
  if (!isDate(date) || !isMin(start) || !isMin(end) || end <= start) return { ok: false, error: '時間を確認してください' };
  // 時間帯つきのシフト（スマレジから取り込んだもの）は、時間帯が開始〜終了とぴったり合うときだけそのまま残す
  const ps = cleanParts(parts ?? null);
  const keep = ps && ps !== 'bad' && ps[0][0] === start && ps[ps.length - 1][1] === end ? ps : null;
  const r = await upsertShift(u.id, { storeId, staffId, date, start, end, parts: keep });
  if (r.live) shiftLive(staffId, date, `${hm(start)}〜${hm(end)}`);
  return { ok: true, message: r.live ? '公開中のシフトに反映しました（本人に通知）' : undefined };
}
export async function saveBulkShiftAction(storeId: number, staffId: number, dates: string[], start: number, end: number): Promise<Result> {
  const u = await requireManager();
  const c = validateBulkShift({ storeId, staffId, dates, start, end });
  if (!c) return { ok: false, error: '同じ月の2日以上と正しい勤務時間を選んでください。' };
  const result = await addEmptyShifts(u.id, c);
  if (!result.ok) return result;
  if (result.live) for (const date of c.dates) shiftLive(c.staffId, date, `${hm(start)}〜${hm(end)}`);
  revalidatePath('/manage/shifts');
  return { ok: true, message: `${c.dates.length}日分を${result.live ? '公開中のシフトに反映' : '一括保存'}しました` };
}
/** 公開中のシフトを店長が直したとき：画面を新しくして、本人に知らせる（今日以降の分だけ） */
function shiftLive(staffId: number, date: string, what: string | null) {
  for (const path of ['/me/shifts', '/me/calendar', '/me/punch', '/manage/tasks', '/manage/slots']) revalidatePath(path);
  if (date < jstParts().date) return;
  notifyLater({
    kind: 'shift_change', title: what ? 'シフトが変わりました' : 'シフトがなくなりました',
    body: `${dateLabel(date)} ${what ?? 'のシフトを店長が外しました'}${what ? '（店長が変更）' : ''}`,
    url: `/me/shifts?ym=${date.slice(0, 7)}&d=${date}`, to: { staffIds: [Number(staffId)] }, data: { date },
  });
}
export async function deleteShiftAction(storeId: number, staffId: number, date: string): Promise<Result> {
  const u = await requireManager();
  if (!isDate(date)) return { ok: false, error: '日付が正しくありません' };
  const r = await upsertShift(u.id, { storeId, staffId, date, delete: true });
  if (r.live) shiftLive(staffId, date, null);
  return { ok: true, message: r.live ? '公開中のシフトから外しました（本人に通知）' : undefined };
}
export async function publishAction(storeId: number, year: number, month: number): Promise<Result> {
  const u = await requireManager();
  const [was] = await sql<{ status: string }[]>`select status from shift_periods where store_id = ${storeId} and year = ${year} and month = ${month}`;
  await publishMonth(u.id, storeId, year, month);
  revalidatePath('/manage/shifts');
  const again = !!was && was.status !== 'draft';
  notifyLater({
    kind: 'shift_published', title: again ? `${month}月のシフトが更新されました` : `${month}月のシフトが公開されました`,
    body: again ? '店長がシフトを直しました。自分のシフトを確かめてください' : 'シフト表で自分のシフトを確かめてください',
    url: `/me/shifts?ym=${year}-${String(month).padStart(2, '0')}`, to: { storeStaff: Number(storeId) }, data: { year, month, again },
  });
  return { ok: true, message: `${month}月のシフトを公開しました。スタッフ全員が見られます` };
}
// ---------- シフトの枠（店長）と、スタッフによるシフトの自由変更 ----------
const cleanLabel = (s: unknown) => String(s ?? '').replace(/[\s　]+/g, ' ').trim().slice(0, 20);
function slotInput(start: unknown, end: unknown, capacity: unknown): string | null {
  const s = Number(start), e = Number(end), c = Number(capacity);
  if (!isMin(s) || !isMin(e) || e <= s) return '時間を確認してください（終わりは始まりより後）';
  if (!Number.isInteger(c) || c < 1 || c > 99) return '人数は1〜99人で入れてください';
  return null;
}
export async function createSlotsAction(storeId: number, dates: string[], start: number, end: number, capacity: number, label: string): Promise<Result> {
  const u = await requireManager();
  if (!(await slotsReady())) return { ok: false, error: NEED_SLOTS_SQL };
  const err = slotInput(start, end, capacity); if (err) return { ok: false, error: err };
  const ds = Array.isArray(dates) ? [...new Set(dates.filter(isDate))] : [];
  if (!ds.length) return { ok: false, error: '枠を作る日を選んでください' };
  if (ds.length > 62) return { ok: false, error: '一度に作れるのは62日分までです' };
  if (!(await listStores()).some((s) => s.id === Number(storeId))) return { ok: false, error: '店舗が見つかりません' };
  const n = await createSlots(u.id, Number(storeId), ds, Number(start), Number(end), Number(capacity), cleanLabel(label));
  revalidatePath('/manage/slots'); revalidatePath('/me/shifts');
  return { ok: true, message: `${n}日分の枠を作りました` };
}
export async function updateSlotAction(id: number, start: number, end: number, capacity: number, label: string): Promise<Result> {
  const u = await requireManager();
  if (!(await slotsReady())) return { ok: false, error: NEED_SLOTS_SQL };
  const err = slotInput(start, end, capacity); if (err) return { ok: false, error: err };
  const ok = await updateSlot(u.id, Number(id), { start: Number(start), end: Number(end), capacity: Number(capacity), label: cleanLabel(label) });
  revalidatePath('/manage/slots'); revalidatePath('/me/shifts');
  return ok ? { ok: true, message: '枠を直しました' } : { ok: false, error: 'この枠は見つかりません。画面を開き直してください' };
}
export async function deleteSlotsAction(ids: number[]): Promise<Result> {
  const u = await requireManager();
  if (!(await slotsReady())) return { ok: false, error: NEED_SLOTS_SQL };
  const xs = Array.isArray(ids) ? ids.map(Number).filter((x) => Number.isInteger(x) && x > 0) : [];
  if (!xs.length) return { ok: false, error: '消す枠を選んでください' };
  const n = await deleteSlots(u.id, xs);
  revalidatePath('/manage/slots'); revalidatePath('/me/shifts');
  return { ok: true, message: `${n}件の枠を消しました（入っている人のシフトはそのままです）` };
}
async function afterSelfMove(r: { ok: true; message: string } | { ok: false; error: string }): Promise<Result> {
  if (r.ok) { revalidatePath('/me/shifts'); revalidatePath('/me/calendar'); revalidatePath('/manage/shifts'); revalidatePath('/manage/slots'); }
  return r;
}
/** 「空きが出ました」を見た（シフト表のタブの数字を消す） */
export async function markNoticesSeenAction(): Promise<Result> {
  const u = await requireUser();
  await markNoticesSeen(u.id);
  return { ok: true };
}
/** 空きのある枠に入る（枠の時間で入る） */
export async function selfAddShiftAction(slotId: number): Promise<Result> {
  const u = await requireUser();
  if (!(await slotsReady())) return { ok: false, error: NEED_SLOTS_SQL };
  const [s] = await sql<{ store_id: number; work_date: string; start_min: number; end_min: number }[]>`select store_id, work_date, start_min, end_min from shift_slots where id = ${Number(slotId)}`;
  if (!s) return { ok: false, error: 'この枠はなくなりました。画面を開き直してください' };
  if (s.store_id !== u.store_id) return { ok: false, error: 'ほかの店舗の枠には入れません' };
  return afterSelfMove(await moveMyShift(u.id, s.store_id, s.work_date, { start: s.start_min, end: s.end_min }, 'add'));
}
/** 枠のない日の欠員に入る（やめた人の時間そのままで） */
export async function selfTakeNoticeAction(noticeId: number): Promise<Result> {
  const u = await requireUser();
  if (!(await slotsReady())) return { ok: false, error: NEED_SLOTS_SQL };
  const [n] = await sql<{ store_id: number; work_date: string; start_min: number; end_min: number }[]>`
    select store_id, work_date, start_min, end_min from shift_notices where id = ${Number(noticeId)} and slot_id is null`;
  if (!n) return { ok: false, error: 'この欠員のお知らせは見つかりません。画面を開き直してください' };
  if (n.store_id !== u.store_id) return { ok: false, error: 'ほかの店舗の欠員には入れません' };
  return afterSelfMove(await moveMyShift(u.id, n.store_id, n.work_date, { start: n.start_min, end: n.end_min }, 'add', Number(noticeId)));
}
/** 自分のシフトの時間を変える（始まりも終わりも、早めても遅らせてもよい） */
export async function selfChangeShiftAction(date: string, start: number, end: number): Promise<Result> {
  const u = await requireUser();
  if (!isDate(date) || !isMin(start) || !isMin(end) || end <= start) return { ok: false, error: '時間を確認してください（終わりは始まりより後）' };
  if (!u.store_id) return { ok: false, error: '店舗が決まっていません。店長に連絡してください' };
  return afterSelfMove(await moveMyShift(u.id, u.store_id, date, { start, end }, 'change'));
}
/** 自分のシフトをやめる（空きが出たら全員にお知らせ） */
export async function selfDeleteShiftAction(date: string): Promise<Result> {
  const u = await requireUser();
  if (!isDate(date)) return { ok: false, error: '日付が正しくありません' };
  if (!u.store_id) return { ok: false, error: '店舗が決まっていません。店長に連絡してください' };
  return afterSelfMove(await moveMyShift(u.id, u.store_id, date, null, 'delete'));
}

// ---------- シフトの取り込み（スマレジの Excel・CSV） ----------
export type ShiftImportPreviewReply = ({ ok: true } & ImportPreview) | { ok: false; error: string };
export async function previewShiftImportAction(form: FormData): Promise<ShiftImportPreviewReply> {
  await requireManager();
  const storeId = Number(form.get('storeId'));
  const f = form.get('file');
  if (!(f instanceof File) || !f.size) return { ok: false, error: 'ファイルを選んでください' };
  if (f.size > MAX_IMPORT_FILE) return { ok: false, error: 'ファイルが大きすぎます（3MBまで）' };
  if (!(await listStores()).some((s) => s.id === storeId)) return { ok: false, error: '店舗が見つかりません' };
  const r = await previewImport(storeId, new Uint8Array(await f.arrayBuffer()));
  return typeof r === 'string' ? { ok: false, error: r } : { ok: true, ...r };
}
export async function applyShiftImportAction(storeId: number, ym: string, entries: unknown, staffIds: unknown, mode: string, newStaff: unknown = []): Promise<Result> {
  const u = await requireManager();
  if (!(await listStores()).some((s) => s.id === Number(storeId))) return { ok: false, error: '店舗が見つかりません' };
  const r = await applyImport(u.id, Number(storeId), String(ym), entries, staffIds, mode === 'fill' ? 'fill' : 'replace', newStaff);
  if (typeof r === 'string') return { ok: false, error: r };
  revalidatePath('/manage/shifts');
  if (r.created.length) revalidatePath('/manage/staff');
  const parts = [r.added && `${r.added}件を入れ`, r.changed && `${r.changed}件の時間を変え`, r.removed && `${r.removed}件を外し`].filter(Boolean);
  const who = r.created.length ? `${r.created.join('、')}さんをスタッフに登録しました。` : '';
  return { ok: true, message: who + (parts.length ? `${Number(ym.slice(5))}月の下書きに、${parts.join('、')}ました` : 'シフトは変わったところはありませんでした') };
}
/** シフト希望の提出依頼を出す日（毎月○日。null で出さない） */
export async function setHopeNoticeDayAction(day: number | null): Promise<Result> {
  const u = await requireManager();
  if (!(await hopeNoticeReady())) return { ok: false, error: 'データベースの準備がまだです。Supabase の SQL Editor で db/update-2026-12-08-hope-notice.sql を実行してください' };
  const d = day === null ? null : Number(day);
  if (d !== null && (!Number.isInteger(d) || d < 1 || d > 28)) return { ok: false, error: '日は1〜28日から選んでください' };
  await sql`update settings set hope_notice_day = ${d} where id = 1`;
  await audit(u.id, 'hope_notice_day', { day: d });
  revalidatePath('/manage/hopes'); revalidatePath('/me', 'layout');
  return { ok: true, message: d ? `毎月${d}日から、翌月分の提出依頼をスタッフのアプリに出します` : '提出依頼の自動通知を止めました' };
}
export async function setHopePeriodAction(storeId: number, year: number, month: number, open: string, deadline: string): Promise<Result> {
  const u = await requireManager();
  const o = open || null, d = deadline || null;
  if ((o && !isDate(o)) || (d && !isDate(d))) return { ok: false, error: '日付が正しくありません' };
  if (o && d && o > d) return { ok: false, error: '受付開始日は締切日より前にしてください' };
  await sql`insert into shift_periods (store_id, year, month, hope_open, hope_deadline) values (${storeId}, ${year}, ${month}, ${o}, ${d})
    on conflict (store_id, year, month) do update set hope_open = excluded.hope_open, hope_deadline = excluded.hope_deadline`;
  await audit(u.id, 'hope_period', { storeId, year, month, open: o, deadline: d });
  revalidatePath('/manage/hopes'); revalidatePath('/me/hopes');
  return { ok: true, message: '受付期間を保存しました' };
}

// ---------- 勤怠（店長） ----------
/** 修正申請を承認・却下する。まとめて出された申請は ids をまとめて渡す */
export async function decideCorrectionAction(ids: number | number[], approve: boolean): Promise<Result> {
  const u = await requireManager();
  const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 20);
  if (!list.length) return { ok: false, error: '申請が見つかりません' };
  const reqs = await sql<{ staff_id: number; work_date: string }[]>`select staff_id, work_date from correction_requests where id = any(${list}::bigint[]) and status = 'pending'`;
  let n:number;
  try{n=await decideCorrections(u.id,list,Boolean(approve));}
  catch(e){if(e instanceof InvalidBreakRequest)return {ok:false,error:e.message};throw e;}
  revalidatePath('/manage/attendance');
  if (!n) return { ok: true, message: 'この申請は、ほかの人がすでに処理しています' };
  for (const k of [...new Set(reqs.map((r) => `${r.staff_id}|${r.work_date}`))]) {
    const [sid, date] = k.split('|');
    notifyLater({
      kind: 'correction_result', title: approve ? '打刻の修正が承認されました' : '打刻の修正申請が却下されました',
      body: `${dateLabel(date)} の打刻${approve ? 'を直しました' : 'は直していません。店長に確認してください'}`,
      url: `/me/calendar?ym=${date.slice(0, 7)}&d=${date}`, to: { staffIds: [Number(sid)] }, data: { date, approved: Boolean(approve) },
    });
  }
  return { ok: true, message: approve ? '承認して勤務記録を直しました' : '申請を却下しました' };
}

// ---------- スタッフ・時給（店長） ----------
export interface StaffInput {
  name: string; kana: string; storeId: number | null; employment: string; transport: number; commuteMeans: string;
  role?: 'staff' | 'manager' | 'admin'; active?: boolean; hourly?: number; wageFrom?: string;
}
export async function saveStaffAction(id: number | null, input: StaffInput): Promise<Result> {
  const u = await requireManager();
  const name = String(input.name ?? '').trim();
  if (!name) return { ok: false, error: '氏名を入力してください' };
  const transport = Math.max(0, Math.round(Number(input.transport) || 0));
  // 権限の変更は管理者だけ
  const role = u.role === 'admin' && input.role ? input.role : undefined;
  if (id === null) {
    if (!input.hourly || !isDate(input.wageFrom)) return { ok: false, error: '時給と適用開始日を入力してください' };
    const mw = minWageAt(await minWages(), input.wageFrom);
    if (input.hourly < mw) return { ok: false, error: `最低賃金（${mw}円）を下回っています` };
    const [s] = await sql<{ id: number }[]>`insert into staff (name, kana, role, employment, store_id, transport_per_day, commute_means, pin_hash)
      values (${name}, ${input.kana || null}, ${role ?? 'staff'}, ${input.employment || 'ﾊﾟｰﾄ'}, ${input.storeId}, ${transport}, ${input.commuteMeans || null}, ${await hashPin(INITIAL_PIN)}) returning id`;
    await sql`insert into wage_rates (staff_id, effective_from, hourly, created_by) values (${s.id}, ${input.wageFrom}, ${input.hourly}, ${u.id})`;
    await audit(u.id, 'staff_create', { id: s.id, name });
    revalidatePath('/manage/staff');
    return { ok: true, message: `${name}さんを登録しました` };
  }
  await sql`update staff set name = ${name}, kana = ${input.kana || null}, employment = ${input.employment || 'ﾊﾟｰﾄ'}, store_id = ${input.storeId},
    transport_per_day = ${transport}, commute_means = ${input.commuteMeans || null},
    role = coalesce(${role ?? null}, role), active = coalesce(${input.active ?? null}, active),
    retired_at = case when ${input.active === false} then coalesce(retired_at, current_date) when ${input.active === true} then null else retired_at end
    where id = ${id}`;
  if (input.active === false) {
    await sql`delete from sessions where staff_id = ${id}`;
  }
  await audit(u.id, 'staff_update', { id, input });
  revalidatePath('/manage/staff');
  return { ok: true, message: '保存しました' };
}

/** 時給を変える。replaceLater：この日より後に入っている変更（予定）を取り消して、この日からずっと新しい時給にする */
export async function addWageAction(staffId: number, from: string, hourly: number, replaceLater = false): Promise<Result> {
  const u = await requireManager();
  if (!isDate(from) || !Number.isInteger(hourly) || hourly <= 0) return { ok: false, error: '時給と適用開始日を確認してください' };
  const mws = await minWages();
  const mw = minWageAt(mws, from);
  if (hourly < mw) return { ok: false, error: `${from} 時点の最低賃金（${mw}円）を下回っています` };
  const existing = await sql<{ effective_from: string; hourly: number }[]>`select effective_from, hourly from wage_rates where staff_id = ${staffId} order by effective_from`;
  const later = existing.filter((r) => r.effective_from > from);
  // 変えたあとの時給が、この先の最低賃金の引き上げ日に下回らないか
  const after = [...existing.filter((r) => r.effective_from < from), { effective_from: from, hourly }, ...(replaceLater ? [] : later)];
  for (const m of mws.filter((x) => x.effective_from > from)) {
    const w = wageAt(after, m.effective_from);
    if (w !== null && w < m.hourly) return { ok: false, error: `${m.effective_from} から最低賃金が ${m.hourly.toLocaleString()}円 になるため、その日から下回ります。時給を上げるか、${m.effective_from} からの時給も入れてください` };
  }
  await sql`insert into wage_rates (staff_id, effective_from, hourly, created_by) values (${staffId}, ${from}, ${hourly}, ${u.id})
    on conflict (staff_id, effective_from) do update set hourly = excluded.hourly, created_by = excluded.created_by, created_at = now()`;
  if (replaceLater && later.length) await sql`delete from wage_rates where staff_id = ${staffId} and effective_from > ${from}`;
  await audit(u.id, 'wage_set', { staffId, from, hourly, removedLater: replaceLater ? later : [] });
  revalidatePath('/manage', 'layout');
  return { ok: true, message: `${from} から時給 ${hourly.toLocaleString()}円 にしました${replaceLater && later.length ? `（後の変更 ${later.length}件は取り消しました）` : ''}` };
}

/** 最低賃金を下回る人をまとめて引き上げる */
export async function raiseToMinWageAction(from: string, hourly: number, staffIds: number[]): Promise<Result> {
  const u = await requireManager();
  if (!isDate(from)) return { ok: false, error: '日付が正しくありません' };
  for (const id of staffIds) {
    await sql`insert into wage_rates (staff_id, effective_from, hourly, created_by) values (${id}, ${from}, ${hourly}, ${u.id})
      on conflict (staff_id, effective_from) do update set hourly = greatest(wage_rates.hourly, excluded.hourly)`;
  }
  await audit(u.id, 'wage_raise_min', { from, hourly, staffIds });
  revalidatePath('/manage', 'layout');
  return { ok: true, message: `${staffIds.length}名の時給を ${from} から ${hourly.toLocaleString()}円 に引き上げました` };
}

export async function resetPinAction(staffId: number): Promise<Result> {
  const u = await requireManager();
  const [t] = await sql<{ role: string }[]>`select role from staff where id = ${staffId}`;
  if (t?.role === 'admin' && u.role !== 'admin') return { ok: false, error: '管理者のパスワードは管理者だけが戻せます' };
  await resetPin(u.id, staffId);
  revalidatePath('/manage/staff');
  return { ok: true, message: `パスワードを ${INITIAL_PIN} に戻しました。次回ログイン時に変更してもらいます` };
}

// ---------- 店舗・端末（店長） ----------
export async function saveStoreAction(id: number | null, name: string, weekday: number, friday: number, weekend: number, active = true): Promise<Result> {
  const u = await requireManager();
  const n = String(name).trim();
  if (!n) return { ok: false, error: '店舗名を入力してください' };
  const b = [weekday, friday, weekend].map((x) => Math.max(0, Math.round(Number(x) || 0)));
  if (id === null) await sql`insert into stores (name, budget_weekday, budget_friday, budget_weekend, sort) values (${n}, ${b[0]}, ${b[1]}, ${b[2]}, (select coalesce(max(sort),0)+1 from stores))`;
  else await sql`update stores set name = ${n}, budget_weekday = ${b[0]}, budget_friday = ${b[1]}, budget_weekend = ${b[2]}, active = ${active} where id = ${id}`;
  await audit(u.id, 'store_save', { id, n, b, active });
  revalidatePath('/manage');
  return { ok: true, message: '保存しました' };
}
export async function setDailyBudgetAction(storeId: number, date: string, amount: number | null): Promise<Result> {
  await requireManager();
  if (!isDate(date)) return { ok: false, error: '日付が正しくありません' };
  if (amount === null) await sql`delete from daily_budgets where store_id = ${storeId} and work_date = ${date}`;
  else await sql`insert into daily_budgets (store_id, work_date, amount) values (${storeId}, ${date}, ${Math.max(0, Math.round(amount))})
    on conflict (store_id, work_date) do update set amount = excluded.amount`;
  return { ok: true };
}
export async function enableTerminalAction(storeId: number) {
  const u = await requireManager();
  await enableTerminal(u.id, storeId);
  await logout(); // 店長のログインは残さない
  redirect('/terminal');
}
export async function disableTerminalAction(managerId: number, pin: string): Promise<Result> {
  // 店舗端末の解除は店長・管理者のパスワードが必要
  const t = await currentTerminal();
  if (!t) redirect('/login');
  const [m] = await sql<{ id: number }[]>`select id from staff where id = ${Number(managerId)} and active and role in ('manager','admin')`;
  if (!m) return { ok: false, error: '店長・管理者を選んでください' };
  const r = await verifyPin(m.id, String(pin));
  if (!r.ok) return r;
  await disableTerminal();
  await audit(m.id, 'terminal_disabled', { storeId: t.store_id });
  redirect('/login');
}

export async function whoami() {
  const u = await requireUser();
  return { id: u.id, name: u.name, manager: isManager(u) };
}

// ---------- 給与明細 ----------
export async function uploadPayslipsAction(form: FormData): Promise<Result> {
  const u = await requireManager();
  const files = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return { ok: false, error: 'PDFを選んでください' };
  if (files.some((f) => f.size > 4_000_000)) return { ok: false, error: 'ファイルが大きすぎます（4MBまで）' };
  const r = await importPayslipFiles(
    await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))),
    { source: 'upload', actorId: u.id },
  );
  revalidatePath('/manage/payslips');
  if (!r.ok) return { ok: false, error: r.error ?? '取り込めませんでした' };
  return { ok: true, message: `${r.slips - r.unmatched.length}人分の明細を取り込みました` };
}
export async function assignPayslipAction(slipName: string, staffId: number): Promise<Result> {
  const u = await requireManager();
  if (!staffId) return { ok: false, error: 'スタッフを選んでください' };
  await assignPayslips(u.id, String(slipName), Number(staffId));
  revalidatePath('/manage/payslips');
  return { ok: true, message: Number(staffId) === -1 ? '対象外にしました' : '結びつけました。次回からは自動で結びつきます' };
}
export async function rotateImportSecretAction(): Promise<Result> {
  const u = await requireManager();
  await rotateImportSecret();
  await audit(u.id, 'import_secret_rotated', {});
  revalidatePath('/manage/payslips');
  return { ok: true, message: '合言葉を作り直しました。Gmail側のスクリプトも新しい合言葉に書き換えてください' };
}
export async function setSlipPinAction(pin: string): Promise<Result> {
  const u = await requireUser();
  const r = await setSlipPin(u.id, String(pin));
  if (!r.ok) return r;
  revalidatePath('/me/payslips');
  revalidatePath('/me/expenses');
  return { ok: true, message: '暗証番号を決めました' };
}
export async function unlockSlipsAction(pin: string): Promise<Result> {
  const u = await requireUser();
  const r = await unlockSlips(u.id, String(pin));
  if (!r.ok) return r;
  revalidatePath('/me/payslips');
  revalidatePath('/me/expenses');
  return { ok: true };
}
export async function lockSlipsAction(): Promise<Result> {
  await requireUser();
  await lockSlips();
  revalidatePath('/me/payslips');
  revalidatePath('/me/expenses');
  return { ok: true, message: '明細を閉じました' };
}
export async function resetSlipPinAction(staffId: number): Promise<Result> {
  const u = await requireManager();
  await resetSlipPin(u.id, Number(staffId));
  return { ok: true, message: '明細の暗証番号を消しました。本人が次に開くときに決め直します' };
}

// ---------- 管理者による勤怠の修正 ----------
export async function editPunchesAction(staffId: number, date: string, items: { id?: number | null; kind: PunchKind; minute: number }[], reason: string, confirmProvisional = false): Promise<Result> {
  const u = await requireManager();
  if (!isDate(date)) return { ok: false, error: '日付が正しくありません' };
  if (!Array.isArray(items) || items.length > 20) return { ok: false, error: '打刻の内容が正しくありません' };
  for (const it of items) if (!KINDS.includes(it.kind) || !isMin(it.minute)) return { ok: false, error: '打刻の内容が正しくありません' };
  const sorted = [...items].sort((a, b) => a.minute - b.minute);
  for (let i = 1; i < sorted.length; i++) {
    // 「休憩なし」は長さ0の休憩として入る
    const zero = sorted[i - 1].kind === 'break_start' && sorted[i].kind === 'break_end';
    if (sorted[i].minute === sorted[i - 1].minute && !zero) return { ok: false, error: '同じ時刻の打刻が2つあります' };
  }
  if(autoBreakDay(date)&&pairedBreaks(sorted).length&&!validateBreakPairs(sorted,pairedBreaks(sorted)))
    return {ok:false,error:'休憩は確定済みの実際の出退勤の区間内に入力してください。'};
  const seq: { kind: PunchKind; minute: number }[] = [];
  for (const it of sorted) {
    if (!canPunch(seq, it.kind)) return { ok: false, error: `打刻の順番が正しくありません（${PUNCH_LABEL[it.kind]} ${Math.floor(it.minute / 60)}:${String(it.minute % 60).padStart(2, '0')}）。出勤 →（休憩開始 → 休憩終了）→ 退勤 の順にしてください` };
    seq.push(it);
  }
  const why = String(reason ?? '').trim().slice(0, 200) || '管理者が修正';
  if (confirmProvisional && !String(reason ?? '').trim()) return { ok: false, error: '実際の退勤・休憩の確認理由を入力してください' };
  const { resolved } = await replaceDayPunches(u.id, Number(staffId), date, sorted, why, confirmProvisional === true);
  revalidatePath('/manage/attendance');
  return { ok: true, message: resolved ? `勤怠を直しました（修正申請${resolved}件を承認にしました）` : '勤怠を直しました' };
}

export async function addAttendanceBulkAction(storeId:number, targets:AttendanceTarget[], input:AttendanceInput):Promise<Result>{
  const u=await requireManager();
  const c=validateAttendanceBulk(storeId,targets,input,jstParts());
  if(!c)return {ok:false,error:'対象日・勤務時間・休憩・理由・実績確認を見直してください。全件未変更です。'};
  const r=await addAttendanceBulk(u.id,c);
  if(!r.ok)return r;
  for(const path of ['/manage/attendance','/manage/attendance/month','/manage/report','/me/punch','/me/calendar'])revalidatePath(path);
  return {ok:true,message:`${c.targets.length}件の勤怠実績を一括登録しました`};
}

// ---------- 受発注の報告（管理者だけ） ----------
export async function setLedgerSheetAction(url: string): Promise<Result> {
  const u = await requireAdmin();
  const id = sheetIdOf(String(url ?? ''));
  if (!id) return { ok: false, error: 'スプレッドシートのURLを貼り付けてください（https://docs.google.com/spreadsheets/d/… の形）' };
  await setLedgerSheet(id);
  await audit(u.id, 'ledger_sheet_set', {});
  revalidatePath('/manage/orders');
  return { ok: true, message: '台帳を登録しました。下のスクリプトをコピーしてください' };
}
export async function rotateLedgerSecretAction(): Promise<Result> {
  const u = await requireAdmin();
  await rotateLedgerSecret();
  await audit(u.id, 'ledger_secret_rotated', {});
  revalidatePath('/manage/orders');
  return { ok: true, message: '合言葉を作り直しました。スクリプトを貼り直してください' };
}

// ---------- 予定表 ----------
function taskPaths() { revalidatePath('/manage/tasks'); revalidatePath('/me/punch'); revalidatePath('/me/calendar'); }
export async function addTaskAction(input: Partial<TaskInput>): Promise<Result> {
  const u = await requireManager();
  const t = cleanTask(input);
  if (typeof t === 'string') return { ok: false, error: t };
  const e = await addTask(u.id, t);
  if (typeof e === 'string') return { ok: false, error: e };
  taskPaths();
  return { ok: true, message: '追加しました', id: e };
}
export async function updateTaskAction(id: number, input: Partial<TaskInput>): Promise<Result> {
  const u = await requireManager();
  const t = cleanTask(input);
  if (typeof t === 'string') return { ok: false, error: t };
  const e = await updateTask(u.id, Number(id), t);
  if (e) return { ok: false, error: e };
  taskPaths();
  return { ok: true, message: '保存しました' };
}
export async function deleteTaskAction(id: number): Promise<Result> {
  const u = await requireManager();
  if (!(await deleteTask(u.id, Number(id)))) return { ok: false, error: 'すでに消されています' };
  taskPaths();
  return { ok: true, message: '消しました' };
}
/** 予定に画像・PDFを付ける（フォームの files に入れて送る） */
export async function addTaskFilesAction(taskId: number, form: FormData): Promise<Result> {
  const u = await requireManager();
  const list = form.getAll('files').filter((f): f is File => typeof f === 'object' && f !== null && 'arrayBuffer' in f).slice(0, MAX_FILES);
  if (!list.length) return { ok: false, error: 'ファイルを選んでください' };
  const files = await Promise.all(list.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
  const e = await addFiles(u.id, Number(taskId), files);
  if (e) return { ok: false, error: e };
  taskPaths();
  return { ok: true, message: `${files.length}件を添付しました` };
}
export async function deleteTaskFileAction(id: number): Promise<Result> {
  const u = await requireManager();
  if (!(await deleteFile(u.id, Number(id)))) return { ok: false, error: 'すでに消されています' };
  taskPaths();
  return { ok: true, message: '添付を外しました' };
}
export async function moveTasksAction(ids: number[], to: string): Promise<Result> {
  const u = await requireManager();
  if (!isDay(to)) return { ok: false, error: '日付が正しくありません' };
  const list = (Array.isArray(ids) ? ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 200);
  const n = await moveTasks(u.id, list, to);
  taskPaths();
  return { ok: true, message: `${n}件を${Number(to.slice(5, 7))}/${Number(to.slice(8, 10))}に回しました` };
}
export async function taskProgressAction(id: number, note: string | null): Promise<Result> {
  const u = await requireUser();
  const e = await setTaskProgress(u, Number(id), typeof note === 'string' ? note : null);
  if (e) return { ok: false, error: e };
  taskPaths();
  return { ok: true, message: note?.trim() ? '「途中」にしました。メモは次の人にも見えます' : '「途中」をやめました' };
}
export async function toggleTaskAction(id: number, done: boolean): Promise<Result> {
  const u = await requireUser();
  const e = await setTaskDone(u, Number(id), !!done);
  if (e) return { ok: false, error: e };
  taskPaths();
  return { ok: true, message: done ? '済にしました' : '未に戻しました' };
}

// ---------- 自分のカレンダーに入れるURL ----------
export async function newCalTokenAction(): Promise<Result> {
  const u = await requireUser();
  await newCalToken(u.id);
  revalidatePath('/me/settings');
  return { ok: true, message: 'カレンダー用のURLを作りました' };
}
export async function dropCalTokenAction(): Promise<Result> {
  const u = await requireUser();
  await dropCalToken(u.id);
  revalidatePath('/me/settings');
  return { ok: true, message: 'URLを取り消しました。カレンダーには新しい予定が入らなくなります' };
}

// ---------- 作業量の予測・シフトの下書きの自動作成 ----------
export async function saveForecastAction(input: unknown): Promise<Result> {
  const u = await requireManager();
  const p = readParams(input);
  await saveForecastParams(u.id, p);
  revalidatePath('/manage/forecast');
  return { ok: true, message: '保存しました' };
}
export type AutoDraftReply = { ok: true; message: string; batch: number; added: DraftWindow[]; days: DraftDay[]; ledger: boolean; using: 'learned' | 'prior' } | { ok: false; error: string };
export async function autoDraftAction(storeId: number, year: number, month: number): Promise<AutoDraftReply> {
  const u = await requireManager();
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return { ok: false, error: '月が正しくありません' };
  try {
    const r = await autoDraft(u.id, Number(storeId), year, month);
    return { ok: true, message: r.added.length ? `${r.added.length}コマを下書きに入れました` : '入れられるシフトはありませんでした', ...r };
  } catch (e) {
    console.error('[auto-draft]', e);
    return { ok: false, error: '下書きを作れませんでした。データベースの準備（SQL）が済んでいるか確認してください' };
  }
}
export async function undoAutoDraftAction(storeId: number, batch: number): Promise<{ ok: true; message: string; removed: DraftWindow[] } | { ok: false; error: string }> {
  const u = await requireManager();
  const removed = await undoAutoDraft(u.id, Number(storeId), Number(batch));
  return { ok: true, message: `${removed.length}コマを取り消しました（あとから時間を直したものは残しています）`, removed };
}

// ---------- 外部連携（APIキー・管理者だけ） ----------
export async function createApiKeyAction(name: string, scopes: string[]): Promise<{ ok: true; key: string } | { ok: false; error: string }> {
  const u = await requireAdmin();
  const n = String(name ?? '').trim().slice(0, 60);
  const sc = [...new Set((Array.isArray(scopes) ? scopes : []).filter(isScope))];
  if (!n) return { ok: false, error: '使い道（例：公式LINE）を入れてください' };
  if (!sc.length) return { ok: false, error: '読める範囲を1つ以上選んでください' };
  const key = await createApiKey(u.id, n, sc);
  revalidatePath('/manage/api');
  return { ok: true, key };
}
export async function revokeApiKeyAction(id: number): Promise<Result> {
  const u = await requireAdmin();
  if (!(await revokeApiKey(u.id, Number(id)))) return { ok: false, error: 'すでに取り消されています' };
  revalidatePath('/manage/api');
  return { ok: true, message: 'APIキーを取り消しました。このキーではもう読めません' };
}

// ---------- 経費精算・旅費精算（管理者だけ） ----------
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
export async function addExpenseAction(input: unknown): Promise<Result> {
  const u = await requireAdmin();
  const c = cleanItem(obj(input));
  if (!c.ok) return c;
  const err = await addItem(u.id, c.value);
  if (err) return { ok: false, error: err };
  revalidatePath('/manage/expenses');
  return { ok: true, message: '追加しました' };
}
export async function addExpensesAction(ym: string, inputs: unknown): Promise<Result> {
  const u = await requireAdmin();
  if (!isYm(ym)) return { ok: false, error: '何月分かが正しくありません' };
  const list = Array.isArray(inputs) ? inputs.slice(0, 100) : [];
  if (!list.length) return { ok: false, error: '入れる行がありません' };
  const vals = [];
  for (let i = 0; i < list.length; i++) {
    const c = cleanItem({ ...obj(list[i]), ym });
    if (!c.ok) return { ok: false, error: `${i + 1}行目：${c.error}` };
    vals.push(c.value);
  }
  const err = await addItems(u.id, ym, vals);
  if (err) return { ok: false, error: err };
  revalidatePath('/manage/expenses');
  return { ok: true, message: `${vals.length}件まとめて追加しました` };
}
export async function updateExpenseAction(id: number, input: unknown): Promise<Result> {
  const u = await requireAdmin();
  const c = cleanItem(obj(input));
  if (!c.ok) return c;
  const err = await updateItem(u.id, Number(id), c.value);
  if (err) return { ok: false, error: err };
  revalidatePath('/manage/expenses');
  return { ok: true, message: '保存しました' };
}
export async function deleteExpenseAction(id: number): Promise<Result> {
  const u = await requireAdmin();
  if (!(await deleteItem(u.id, Number(id)))) return { ok: false, error: 'その行は見つかりませんでした（消された可能性があります）' };
  revalidatePath('/manage/expenses');
  return { ok: true, message: '消しました' };
}
export async function saveExpenseFooterAction(input: unknown): Promise<Result> {
  const u = await requireAdmin();
  const c = cleanFooter(obj(input));
  if (!c.ok) return c;
  await saveFooter(u.id, c.value);
  revalidatePath('/manage/expenses');
  return { ok: true, message: '保存しました' };
}
export async function saveTravelAction(input: unknown): Promise<Result> {
  const u = await requireAdmin();
  const c = cleanTravel(obj(input));
  if (!c.ok) return c;
  await saveTravel(u.id, c.value);
  revalidatePath('/manage/expenses');
  return { ok: true, message: '保存しました' };
}
export async function deleteTravelAction(ym: string): Promise<Result> {
  const u = await requireAdmin();
  if (!isYm(ym)) return { ok: false, error: '何月分かが正しくありません' };
  if (!(await deleteTravel(u.id, ym))) return { ok: false, error: 'この月の旅費精算書は見つかりませんでした' };
  revalidatePath('/manage/expenses');
  return { ok: true, message: '消しました' };
}
export async function rotateExpenseSecretAction(): Promise<Result> {
  const u = await requireAdmin();
  await rotateExpenseSecret();
  await audit(u.id, 'expense_secret_rotated', {});
  revalidatePath('/manage/expenses');
  return { ok: true, message: '合言葉を作り直しました。Apps Script のスクリプトを貼り替えてください' };
}

// ---------- 通知（スマホのポップアップ・AI工場長） ----------
/** スマホの通知を受け取るための公開鍵（なければサーバーが作る） */
export async function pushKeyAction(): Promise<Result & { key?: string }> {
  await requireUser();
  const k = await notifyKeys();
  if (!k) return { ok: false, error: NEED_NOTIFY_SQL };
  return { ok: true, key: k.vapid_public };
}
export async function subscribePushAction(sub: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }, ua: string): Promise<Result> {
  const u = await requireUser();
  if (!(await notifyReady())) return { ok: false, error: NEED_NOTIFY_SQL };
  const endpoint = String(sub?.endpoint ?? ''), p256dh = String(sub?.keys?.p256dh ?? ''), auth = String(sub?.keys?.auth ?? '');
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || p256dh.length > 200 || !auth || auth.length > 100) return { ok: false, error: '通知の登録に失敗しました。もう一度お試しください' };
  await saveSubscription(u.id, { endpoint, keys: { p256dh, auth } }, String(ua ?? '').slice(0, 200));
  return { ok: true, message: 'このスマホで通知を受け取ります' };
}
export async function unsubscribePushAction(endpoint: string): Promise<Result> {
  const u = await requireUser();
  if (await notifyReady()) await deleteSubscription(u.id, String(endpoint ?? '').slice(0, 1000));
  return { ok: true, message: 'このスマホの通知を止めました' };
}
/** 自分に試しの通知を送る */
export async function testPushAction(): Promise<Result> {
  const u = await requireUser();
  if (!(await notifyReady())) return { ok: false, error: NEED_NOTIFY_SQL };
  const r = await sendNow({ kind: 'test', title: 'カープ勤怠の通知', body: 'このように届きます（試しの通知です）', url: '/me/punch', to: { staffIds: [u.id] } });
  return r.pushed ? { ok: true, message: `通知を送りました（${r.pushed}台）` } : { ok: false, error: 'このスマホが通知を受け取る設定になっていません。「通知を受け取る」を押してください' };
}
/** AI工場長（公式LINE）の送り先。合言葉はなければサーバーが作る */
export async function saveWebhookAction(url: string): Promise<Result> {
  const u = await requireAdmin();
  if (!(await notifyReady())) return { ok: false, error: NEED_NOTIFY_SQL };
  const v = String(url ?? '').trim();
  if (v && (!/^https:\/\/[^\s]+$/.test(v) || v.length > 500)) return { ok: false, error: '送り先は https:// で始まるURLにしてください' };
  await notifyKeys();
  await sql`update notify_settings set webhook_url = ${v || null}, webhook_secret = coalesce(webhook_secret, ${newWebhookSecret()}), updated_at = now() where id = 1`;
  await audit(u.id, 'notify_webhook', { url: v ? v.replace(/\?.*$/, '') : null });
  revalidatePath('/manage/notify');
  return { ok: true, message: v ? '送り先を保存しました' : 'AI工場長への送信を止めました' };
}
export async function renewWebhookSecretAction(): Promise<Result> {
  const u = await requireAdmin();
  if (!(await notifyReady())) return { ok: false, error: NEED_NOTIFY_SQL };
  await notifyKeys();
  await sql`update notify_settings set webhook_secret = ${newWebhookSecret()}, updated_at = now() where id = 1`;
  await audit(u.id, 'notify_webhook_secret', {});
  revalidatePath('/manage/notify');
  return { ok: true, message: '合言葉を作り直しました。新しい合言葉を三浦さんに伝えてください' };
}
export async function testWebhookAction(): Promise<Result> {
  const u = await requireAdmin();
  if (!(await notifyReady())) return { ok: false, error: NEED_NOTIFY_SQL };
  const r = await sendNow({ kind: 'test', title: 'カープ勤怠からの試しの送信', body: 'AI工場長に届いていれば成功です', url: '/manage/notify', to: { staffIds: [u.id] } });
  if (r.webhook === null) return { ok: false, error: '送り先がまだ保存されていません' };
  return /^2\d\d$/.test(r.webhook) ? { ok: true, message: `AI工場長に送りました（返事 ${r.webhook}）` } : { ok: false, error: `AI工場長から正しい返事がありませんでした（${r.webhook}）。URLを確かめてください` };
}

/** 欠員が出たときにメール（Gmail）で知らせる宛先 */
export async function saveMailToAction(addr: string): Promise<Result> {
  const u = await requireAdmin();
  const v = String(addr ?? '').trim();
  if (v && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || v.length > 200)) return { ok: false, error: 'メールアドレスを確かめてください' };
  try { await sql`update notify_settings set mail_to = ${v || null}, updated_at = now() where id = 1`; }
  catch { return { ok: false, error: 'データベースの準備がまだです。Supabase の SQL Editor で db/update-2026-12-09-vacancy.sql を実行してください' }; }
  await audit(u.id, 'notify_mail_to', { set: !!v });
  revalidatePath('/manage/notify');
  return { ok: true, message: v ? 'メールの宛先を保存しました' : 'メールでのお知らせを止めました' };
}
export async function testMailAction(): Promise<Result> {
  await requireAdmin();
  try {
    const to = await queueTestMail();
    if (!to) return { ok: false, error: '先に送り先のメールアドレスを保存してください' };
    return { ok: true, message: 'テストメールを用意しました。5分以内に Gmail から届きます（Apps Script の setup が済んでいれば）' };
  } catch { return { ok: false, error: 'データベースの準備がまだです。Supabase の SQL Editor で db/update-2026-12-09-vacancy.sql を実行してください' }; }
}
