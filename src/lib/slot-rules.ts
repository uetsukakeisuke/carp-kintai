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
const clash = (a: Pick<Slot, 'start_min' | 'end_min'>, b: Pick<Slot, 'start_min' | 'end_min'>) => a.start_min < b.end_min && b.start_min < a.end_min;
export type Ranged = (SlotRange & { prefer?: number | null }) | null | undefined;
/**
 * その日のシフト（希望）を枠に割り当てる。1人は、時間の重なる枠のうち1つにしか数えない
 * （13:00〜18:00 の枠が2つあっても、1人で2枠を埋めたことにはしない）。
 * 時間の重ならない枠（入荷 9〜12 と 出荷 13〜18）なら、通しの人は両方に数える。
 * 選び方：空きのある枠 → その中で prefer（本人が押した枠）→（preferFirst なら押した枠がいちばん先。希望の段階は先着ではないので満員でも押せる）→ 重なりの長い枠 → 早い枠。並び順に早い者から割り当てる。
 * of[i]：i番目の人が入った枠の id
 */
/** 割り当ての順番をどの画面でも同じにする（スタッフの番号順） */
export const byStaff = <T extends { staff_id: number }>(rs: T[]) => [...rs].sort((a, b) => a.staff_id - b.staff_id);
export function assignSlots(slots: Slot[], ranges: Ranged[], opt: { preferFirst?: boolean } = {}): { count: Record<number, number>; of: number[][] } {
  const count: Record<number, number> = Object.fromEntries(slots.map((x) => [x.id, 0]));
  const of = ranges.map((r) => {
    if (!r) return [];
    const segs = segmentsOf(r);
    const cand = slots.filter((x) => inSlot(r, x)).map((x) => ({ x, ov: overlapMin(segs, x.start_min, x.end_min) }))
      .sort((a, b) => (opt.preferFirst ? Number(b.x.id === r.prefer) - Number(a.x.id === r.prefer) : 0)
        || Number(count[b.x.id] < b.x.capacity) - Number(count[a.x.id] < a.x.capacity)
        || Number(b.x.id === r.prefer) - Number(a.x.id === r.prefer)
        || b.ov - a.ov || a.x.start_min - b.x.start_min || a.x.id - b.x.id);
    const got: Slot[] = [];
    for (const { x } of cand) if (!got.some((g) => clash(g, x))) got.push(x);
    for (const g of got) count[g.id]++;
    return got.map((g) => g.id);
  });
  return { count, of };
}
/** その日の枠ごとの人数 */
export const fillCount = (slots: Slot[], ranges: Ranged[]) => assignSlots(slots, ranges).count;
/** 1つの枠の人数（同じ日のほかの枠も渡す） */
export function filled(slot: Slot, shifts: SlotRange[], daySlots: Slot[] = [slot]): number {
  return fillCount(daySlots.some((x) => x.id === slot.id) ? daySlots : [...daySlots, slot], shifts)[slot.id] ?? 0;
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
  }
  const base = fillCount(slots, others);
  const before = new Set(assignSlots(slots, [...others, old]).of.at(-1));
  const withNext = assignSlots(slots, [...others, next]);
  const mine = new Set(withNext.of.at(-1));
  for (const s of slots) {
    if (!mine.has(s.id) || before.has(s.id)) continue;
    if (withNext.count[s.id] > s.capacity) return { ok: false, error: `${slotName(s)} は空きがありません` };
  }
  const freed = slots
    .filter((s) => before.has(s.id) && !mine.has(s.id))
    .map((s) => ({ slot: s, open: s.capacity - base[s.id] }))
    .filter((x) => x.open > 0);
  return { ok: true, freed };
}

/** 時間の変更：始まりも終わりも、早めても遅らせてもよい（新しく入る時間は空きのある枠の中だけ。checkMove で確かめる） */
export function laterOnly(old: SlotRange, next: SlotRange): string | null {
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
