// シフトの枠（会社が作る「日・時間帯・人数」）と、スタッフが自分で入る・変える・やめるときの決まり。
// 画面とサーバーの両方で使う（データベースには触らない）
import type { Part } from './shift-parts';

export type SlotRange = { start: number; end: number; parts?: Part[] | null };
export type Slot = { id: number; work_date: string; start_min: number; end_min: number; capacity: number; label: string };

const hm = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
export const slotName = (s: Pick<Slot, 'start_min' | 'end_min' | 'label'>) => `${s.label ? s.label + ' ' : ''}${hm(s.start_min)}〜${hm(s.end_min)}`;
/** 午前・午後（枠の始まりで決める） */
export const halfOf = (s: Pick<Slot, 'start_min'>) => (s.start_min < 12 * 60 ? '午前' : '午後');

export function segmentsOf(r: SlotRange | null | undefined): Part[] {
  if (!r) return [];
  return r.parts && r.parts.length ? r.parts.map(([a, b]) => [a, b] as Part) : [[r.start, r.end]];
}
function overlapMin(segs: Part[], a: number, b: number): number {
  return segs.reduce((t, [s, e]) => t + Math.max(0, Math.min(e, b) - Math.max(s, a)), 0);
}
/** そのシフトが枠の人数に入るか（枠と1時間以上重なる。1時間より短い枠は全部重なる） */
export function inSlot(r: SlotRange | null | undefined, slot: Pick<Slot, 'start_min' | 'end_min'>): boolean {
  if (!r) return false;
  const need = Math.min(60, slot.end_min - slot.start_min);
  return overlapMin(segmentsOf(r), slot.start_min, slot.end_min) >= need;
}
export function filled(slot: Slot, shifts: SlotRange[]): number {
  return shifts.filter((s) => inSlot(s, slot)).length;
}
/** a から b を引いた時間帯 */
export function subtract(a: Part[], b: Part[]): Part[] {
  let out = a.map(([s, e]) => [s, e] as Part);
  for (const [bs, be] of b) {
    out = out.flatMap(([s, e]): Part[] => {
      if (be <= s || bs >= e) return [[s, e]];
      const r: Part[] = [];
      if (bs > s) r.push([s, bs]);
      if (be < e) r.push([be, e]);
      return r;
    });
  }
  return out.filter(([s, e]) => e > s);
}

/** 枠と枠の間がこれ以下（分）なら、その間も入ってよい */
export const GAP_OK = 60;

export type MoveCheck = { ok: true; freed: { slot: Slot; open: number }[] } | { ok: false; error: string };

/**
 * old（今のシフト。なければ null）を next（変えたあと。やめるなら null）にしてよいか。
 * - 新しく入る時間は、その日の枠の中だけ
 * - 新しく人数に入る枠は、ほかの人だけで満員ならだめ
 * - 抜ける枠で空きができたものを freed で返す（「空きが出ました」のお知らせ用）
 * others：同じ日の、本人以外のシフト
 */
export function checkMove(old: SlotRange | null, next: SlotRange | null, slots: Slot[], others: SlotRange[]): MoveCheck {
  if (next) {
    const added = subtract(segmentsOf(next), segmentsOf(old));
    if (added.length) {
      if (!slots.length) return { ok: false, error: 'この日はシフトの枠がないため、入る・延ばすことはできません' };
      // 枠と枠の間が1時間以内（昼休みなど）なら、その間も枠の中とみなす（9:00〜12:00 と 13:00〜18:00 → 9:00〜18:00 に入れる）
      const sorted = [...slots].sort((a, b) => a.start_min - b.start_min);
      const cover: Part[] = sorted.map((s) => [s.start_min, s.end_min] as Part);
      for (let i = 1; i < sorted.length; i++) {
        const gapS = sorted.slice(0, i).reduce((m, s) => Math.max(m, s.end_min), 0), gapE = sorted.at(i)!.start_min;
        if (gapE > gapS && gapE - gapS <= GAP_OK) cover.push([gapS, gapE]);
      }
      if (subtract(added, cover).length) return { ok: false, error: `枠の外の時間は入れられません（この日の枠：${slots.map(slotName).join('、')}）` };
    }
    for (const s of slots) {
      if (!inSlot(next, s) || inSlot(old, s)) continue;
      if (filled(s, others) >= s.capacity) return { ok: false, error: `${slotName(s)} は空きがありません` };
    }
  }
  const freed = slots
    .filter((s) => inSlot(old, s) && !inSlot(next, s))
    .map((s) => ({ slot: s, open: s.capacity - filled(s, others) }))
    .filter((x) => x.open > 0);
  return { ok: true, freed };
}

/** 時間の変更：始まりは早めても遅らせてもよい。終わりは今より早くできない（早く帰りたいときは店長に相談） */
export function laterOnly(old: SlotRange, next: SlotRange): string | null {
  if (next.end < old.end) return '終わりを今より早くすることはできません（早く帰りたいときは店長に相談してください）';
  if (next.start === old.start && next.end === old.end && !(old.parts && old.parts.length > 1)) return '時間が今と同じです';
  return null;
}

/** スタッフが自分で変えられるのは、シフトが始まる12時間前まで（過ぎたら店長だけ） */
export const SELF_EDIT_HOURS = 12;
/** その日・その時刻に始まるシフトを、自分で変えられる最後の時刻（ミリ秒） */
export function selfEditDeadline(date: string, startMin: number): number {
  return Date.parse(`${date}T00:00:00+09:00`) + startMin * 60_000 - SELF_EDIT_HOURS * 3_600_000;
}
export const canSelfEdit = (date: string, startMin: number, now = Date.now()) => now < selfEditDeadline(date, startMin);
/** 期限の表示（例：12/9 21:00） */
export function deadlineText(date: string, startMin: number): string {
  const d = new Date(selfEditDeadline(date, startMin) + 9 * 3_600_000); // 日本時間の数字にする
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
