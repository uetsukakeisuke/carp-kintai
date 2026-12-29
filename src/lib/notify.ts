import 'server-only';
import { createHmac, randomBytes } from 'node:crypto';
import { after } from 'next/server';
import webpush from 'web-push';
import { sql } from './db';

// 通知：スマホのポップアップ（Web Push）と、公式LINE「AI工場長」への送信（Webhook）。
// 表は db/update-2026-12-09-notify.sql で作る。作る前は何もしない（アプリはこれまでどおり動く）。

export const APP_ORIGIN = process.env.APP_ORIGIN
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'https://carp-kintai.vercel.app');

let ready: { ok: boolean; at: number } | null = null;
export async function notifyReady(): Promise<boolean> {
  if (ready && (ready.ok || Date.now() - ready.at < 60_000)) return ready.ok;
  let ok = false;
  try {
    const [r] = await sql<{ n: number }[]>`select count(*)::int as n from information_schema.tables
      where table_schema = current_schema() and table_name in ('push_subscriptions', 'notify_settings', 'notify_log')`;
    ok = r.n === 3;
  } catch { ok = false; }
  ready = { ok, at: Date.now() };
  return ok;
}
export const NEED_NOTIFY_SQL = 'データベースの準備がまだです。Supabase の SQL Editor で db/update-2026-12-09-notify.sql を実行してください';

type Keys = { vapid_public: string; vapid_private: string; webhook_url: string | null; webhook_secret: string | null };
/** 通知の鍵。なければサーバーがその場で作って保存する（人が鍵を扱わなくてよいように） */
export async function notifyKeys(): Promise<Keys | null> {
  if (!(await notifyReady())) return null;
  const [r] = await sql<Keys[]>`select vapid_public, vapid_private, webhook_url, webhook_secret from notify_settings where id = 1`;
  if (r?.vapid_public && r.vapid_private) return r;
  const k = webpush.generateVAPIDKeys();
  const [w] = await sql<Keys[]>`insert into notify_settings (id, vapid_public, vapid_private) values (1, ${k.publicKey}, ${k.privateKey})
    on conflict (id) do update set vapid_public = coalesce(notify_settings.vapid_public, excluded.vapid_public), vapid_private = coalesce(notify_settings.vapid_private, excluded.vapid_private)
    returning vapid_public, vapid_private, webhook_url, webhook_secret`;
  return w;
}
export const newWebhookSecret = () => randomBytes(24).toString('base64url');

/** 通知の宛先：スタッフの id、または「店舗のスタッフ全員」「管理者全員」 */
export type To = { staffIds?: number[]; storeStaff?: number; managers?: boolean; except?: number };
export type Msg = {
  kind: 'hope_request' | 'hope_reminder' | 'vacancy' | 'shift_change' | 'correction_request' | 'correction_result' | 'shift_published' | 'break_alert' | 'work_limit' | 'auto_out' | 'monthly_shift_draft' | 'test';
  title: string; // 例：空きが出ました
  body: string; // 例：12/10(木) 出荷 13:00〜18:00 に空きが1人
  url: string; // アプリ内のパス（例 /me/shifts?d=2026-12-10）
  to: To;
  key?: string; // 同じ鍵の通知は1回だけ送る
  data?: Record<string, unknown>;
  mail?: boolean; // 管理者あてのメール（Gmail）にも送る
  mailNote?: string; // メールにだけ書き足す一文（例：誰がやめたか）
};
type Person = { id: number; name: string; role: string; store_id: number | null; payroll_code: string | null };

async function recipients(to: To): Promise<Person[]> {
  const rows = await sql<Person[]>`
    select id, name, role, store_id, payroll_code from staff s where active and (
      id = any(${to.staffIds ?? []}::int[])
      or (${to.storeStaff ?? null}::int is not null and store_id = ${to.storeStaff ?? null}::int and role = 'staff'
          and coalesce(to_jsonb(s)->>'pay_type', 'hourly') <> 'monthly')
      or (${!!to.managers} and role in ('manager', 'admin'))
    ) order by id`;
  return rows.filter((r) => r.id !== to.except);
}

/** すぐ送る（結果を返す）。テスト送信・定時の送信で使う */
export async function sendNow(msg: Msg): Promise<{ recipients: number; pushed: number; webhook: string | null; skipped?: boolean }> {
  const keys = await notifyKeys();
  if (!keys) return { recipients: 0, pushed: 0, webhook: null, skipped: true };
  if (msg.key) {
    // 同じ鍵の通知は1回だけ（先に記録を作れた方だけが送る）
    const [got] = await sql<{ id: string }[]>`insert into notify_log (kind, key, title) values (${msg.kind}, ${msg.key}, ${msg.title}) on conflict (key) do nothing returning id`;
    if (!got) return { recipients: 0, pushed: 0, webhook: null, skipped: true };
    const r = await deliver(keys, msg);
    await sql`update notify_log set recipients = ${r.recipients}, pushed = ${r.pushed}, webhook = ${r.webhook} where id = ${got.id}`;
    return r;
  }
  const r = await deliver(keys, msg);
  await sql`insert into notify_log (kind, title, recipients, pushed, webhook) values (${msg.kind}, ${msg.title}, ${r.recipients}, ${r.pushed}, ${r.webhook})`;
  return r;
}

/** 画面の返事を待たせずに、あとで送る（保存のあとに呼ぶ） */
export function notifyLater(msg: Msg) {
  try {
    after(async () => { try { await sendNow(msg); } catch (e) { console.error('notify', (e as Error).message); } });
  } catch {
    void sendNow(msg).catch(() => {});
  }
}

async function deliver(keys: Keys, msg: Msg) {
  const people = await recipients(msg.to);
  if (!people.length) { if (msg.mail) await queueMail(msg, msg.url.startsWith('http') ? msg.url : APP_ORIGIN + msg.url); return { recipients: 0, pushed: 0, webhook: null }; }
  const url = msg.url.startsWith('http') ? msg.url : APP_ORIGIN + msg.url;
  const [pushed, webhook] = await Promise.all([push(keys, people, msg, url), hook(keys, people, msg, url), msg.mail ? queueMail(msg, url) : null]);
  return { recipients: people.length, pushed, webhook };
}

async function push(keys: Keys, people: Person[], msg: Msg, url: string): Promise<number> {
  const subs = await sql<{ id: number; endpoint: string; p256dh: string; auth: string }[]>`
    select id, endpoint, p256dh, auth from push_subscriptions where staff_id = any(${people.map((p) => p.id)}::int[]) and fails < 5`;
  if (!subs.length) return 0;
  const payload = JSON.stringify({ title: msg.title, body: msg.body, url, tag: msg.kind });
  const opts = { vapidDetails: { subject: APP_ORIGIN, publicKey: keys.vapid_public, privateKey: keys.vapid_private }, TTL: 60 * 60 * 24, timeout: 8000 };
  let ok = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, opts);
      ok++;
      await sql`update push_subscriptions set last_ok_at = now(), fails = 0 where id = ${s.id}`;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      // 404・410＝その宛先はもう使えない（通知をオフにした・アプリを消した）
      if (code === 404 || code === 410) await sql`delete from push_subscriptions where id = ${s.id}`;
      else await sql`update push_subscriptions set fails = fails + 1 where id = ${s.id}`;
    }
  }));
  return ok;
}

/** AI工場長（公式LINE）へ送る。本文は JSON、署名は X-Carp-Signature（HMAC-SHA256） */
async function hook(keys: Keys, people: Person[], msg: Msg, url: string): Promise<string | null> {
  if (!keys.webhook_url || !keys.webhook_secret) return null;
  const body = JSON.stringify({
    event: msg.kind, title: msg.title, text: `${msg.title}\n${msg.body}\n${url}`, body: msg.body, url,
    recipients: people.map((p) => ({ id: p.id, name: p.name, code: p.payroll_code, role: p.role === 'staff' ? 'staff' : 'manager' })),
    data: msg.data ?? {}, sentAt: new Date().toISOString(),
  });
  const sig = 'sha256=' + createHmac('sha256', keys.webhook_secret).update(body).digest('hex');
  try {
    const res = await fetch(keys.webhook_url, {
      method: 'POST', body, signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json', 'X-Carp-Event': msg.kind, 'X-Carp-Signature': sig },
    });
    return String(res.status);
  } catch (e) {
    return ((e as Error).name === 'TimeoutError' ? 'timeout' : 'error').slice(0, 20);
  }
}

// ---------------- スマホの受け取り先の登録 ----------------
export async function saveSubscription(staffId: number, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, ua: string | null) {
  await sql`insert into push_subscriptions (staff_id, endpoint, p256dh, auth, ua) values (${staffId}, ${sub.endpoint}, ${sub.keys.p256dh}, ${sub.keys.auth}, ${ua})
    on conflict (endpoint) do update set staff_id = excluded.staff_id, p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua, fails = 0`;
}
export async function deleteSubscription(staffId: number, endpoint: string) {
  await sql`delete from push_subscriptions where staff_id = ${staffId} and endpoint = ${endpoint}`;
}

// ---------------- 管理者あてのメール（Gmail） ----------------
// アプリから直接メールは送らず、送る内容をためておく。info@ の Google Apps Script が数分ごとに取りに来て Gmail で送る。
export async function mailTo(): Promise<string | null> {
  try {
    const [r] = await sql<{ m: string | null }[]>`select to_jsonb(n)->>'mail_to' as m from notify_settings n where id = 1`;
    return r?.m || null;
  } catch { return null; }
}
async function queueMail(msg: Msg, url: string) {
  const to = await mailTo();
  if (!to) return;
  try {
    await sql`insert into notify_mail (to_addr, subject, body) values (${to}, ${`【カープ勤怠】${msg.title}`}, ${`${msg.body}${msg.mailNote ? `\n${msg.mailNote}` : ''}\n\n${url}\n\n（カープ勤怠から自動で送っています）`})`;
  } catch { /* 表がまだない（SQL の実行前） */ }
}
/** Apps Script が取りに来る：まだ送っていないメールを渡し、渡したものは送った扱いにする */
export async function takeMails(limit = 20) {
  return sql<{ id: string; to_addr: string; subject: string; body: string }[]>`
    update notify_mail set sent_at = now() where id in (select id from notify_mail where sent_at is null order by id limit ${limit} for update skip locked)
    returning id, to_addr, subject, body`;
}

/** テストメールをためる（Apps Script が次に取りに来たときに送る） */
export async function queueTestMail(): Promise<string | null> {
  const to = await mailTo();
  if (!to) return null;
  await sql`insert into notify_mail (to_addr, subject, body) values (${to}, '【カープ勤怠】テストメール', ${`欠員が出たときは、このようにメールでお知らせします。\n\n${APP_ORIGIN}/manage/notify\n\n（カープ勤怠から自動で送っています）`})`;
  return to;
}
