import 'server-only';
import { sql, audit } from './db';
import { isManager, type User } from './auth';

// 予定表（指示）に付ける画像・PDF（db/update-2026-12-14-task-files.sql）
export type TaskFile = { id: number; name: string; mime: string; size: number };
export const MAX_FILES = 6;
export const MAX_BYTES = 4_000_000;
export const NEED_FILES_SQL = '添付を使うには、データベースの更新（db/update-2026-12-14-task-files.sql）が必要です';

let ready: { ok: boolean; at: number } | null = null;
export async function filesReady(): Promise<boolean> {
  if (ready && (ready.ok || Date.now() - ready.at < 60_000)) return ready.ok;
  let ok = false;
  try {
    const [r] = await sql<{ n: number }[]>`select count(*)::int as n from information_schema.tables where table_schema = current_schema() and table_name = 'task_files'`;
    ok = r.n === 1;
  } catch { ok = false; }
  ready = { ok, at: Date.now() };
  return ok;
}

/** 中身の先頭で種類を見分ける（名前や送られてきた種類は信じない） */
export function sniff(b: Uint8Array): TaskFile['mime'] | null {
  const at = (i: number, ...xs: number[]) => xs.every((x, j) => b[i + j] === x);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (at(0, 0x25, 0x50, 0x44, 0x46, 0x2d)) return 'application/pdf';
  return null;
}
const cleanName = (s: string) => s.replace(/[\u0000-\u001f\u007f/\\]/g, '').trim().slice(0, 120) || 'ファイル';

/** 予定ごとの添付（中身は読まない） */
export async function filesOf(taskIds: number[]): Promise<Map<number, TaskFile[]>> {
  const m = new Map<number, TaskFile[]>();
  if (!taskIds.length || !(await filesReady())) return m;
  const rows = await sql<(TaskFile & { task_id: number })[]>`select id::int as id, task_id, name, mime, size from task_files where task_id = any(${taskIds}::int[]) order by id`;
  for (const r of rows) { const { task_id, ...f } = r; (m.get(task_id) ?? m.set(task_id, []).get(task_id)!).push(f); }
  return m;
}

export async function addFiles(actorId: number, taskId: number, files: { name: string; bytes: Uint8Array }[]): Promise<string | null> {
  if (!(await filesReady())) return NEED_FILES_SQL;
  if (!files.length) return 'ファイルがありません';
  const checked: { name: string; mime: string; bytes: Uint8Array }[] = [];
  for (const f of files) {
    if (f.bytes.length > MAX_BYTES) return `「${cleanName(f.name)}」が大きすぎます（4MBまで）`;
    const mime = sniff(f.bytes);
    if (!mime) return `「${cleanName(f.name)}」は付けられません（写真・画像〔JPEG・PNG・WebP・GIF〕かPDFだけです）`;
    checked.push({ name: cleanName(f.name), mime, bytes: f.bytes });
  }
  return sql.begin(async (tx) => {
    const [t] = await tx<{ id: number }[]>`select id from day_tasks where id = ${taskId} for update`;
    if (!t) return '予定が見つかりません（消された可能性があります）';
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from task_files where task_id = ${taskId}`;
    if (n + checked.length > MAX_FILES) return `添付は1つの予定に${MAX_FILES}件までです（いま${n}件）`;
    for (const f of checked) {
      await tx`insert into task_files (task_id, name, mime, size, data, created_by) values (${taskId}, ${f.name}, ${f.mime}, ${f.bytes.length}, ${Buffer.from(f.bytes)}, ${actorId})`;
    }
    await tx`insert into audit_log (actor_id, action, detail) values (${actorId}, 'task_file_add', ${tx.json({ taskId, names: checked.map((f) => f.name) })})`;
    return null;
  }) as Promise<string | null>;
}

export async function deleteFile(actorId: number, id: number): Promise<boolean> {
  if (!(await filesReady())) return false;
  const [r] = await sql<{ task_id: number; name: string }[]>`delete from task_files where id = ${id} returning task_id, name`;
  if (r) await audit(actorId, 'task_file_delete', { id, taskId: r.task_id, name: r.name });
  return !!r;
}

/** 見てよい人だけに中身を返す：店長・管理者はどれでも、スタッフは自分の店の予定表の分 */
export async function readFile(u: User, id: number): Promise<{ name: string; mime: string; data: Buffer } | null> {
  if (!(await filesReady())) return null;
  const [f] = await sql<{ name: string; mime: string; data: Buffer; store_id: number }[]>`
    select f.name, f.mime, f.data, t.store_id from task_files f join day_tasks t on t.id = f.task_id where f.id = ${id}`;
  if (!f) return null;
  if (!isManager(u)) {
    const [s] = await sql<{ id: number | null }[]>`select coalesce((select store_id from staff where id = ${u.id}),
      (select id from stores where active order by sort, id limit 1)) as id`;
    if (s?.id !== f.store_id) return null;
  }
  return { name: f.name, mime: f.mime, data: f.data };
}
