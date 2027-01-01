// 勤怠・人件費の計算ロジック（画面・給与報告・テストで共通）
// 時刻はすべて「勤務日の 0:00 からの分」。日付をまたぐ勤務は 1440 以上。

export type PunchKind = 'in' | 'break_start' | 'break_end' | 'out';
export interface Punch { kind: PunchKind; minute: number }
export interface WageRate { effective_from: string; hourly: number }
export interface MinWage { effective_from: string; hourly: number }

export const NIGHT_START = 22 * 60; // 22:00
export const NIGHT_END = 29 * 60;   // 翌 5:00
export const NIGHT_PAY_FROM = '2027-01-01'; // 過去の給与報告は自動で変更しない。別途確認する。
export const NIGHT_WORK_WARNING = '⚠️ 深夜勤務（22:00〜翌5:00）は原則避けてください。必要な場合は管理者に確認し、実際の勤務は正しく打刻してください。';
export function nightWarningAt(minute: number, advance = 0): boolean {
  const m = ((minute % 1440) + 1440) % 1440;
  return m >= NIGHT_START - advance || m < 5 * 60;
}
/** 勤務日当日の早朝と、翌日5時までの深夜帯。 */
export function nightOverlap(a:number,b:number):number {
  return overlap(a,b,0,5*60) + overlap(a,b,NIGHT_START,NIGHT_END);
}
export const DAILY_LIMIT = 8 * 60;  // 1日8時間

export function overlap(a: number, b: number, c: number, d: number): number {
  return Math.max(0, Math.min(b, d) - Math.max(a, c));
}

/** 休憩の自動控除（シフト予定の計算用）：6時間超で45分、8時間超で60分 */
export function autoBreak(duration: number): number {
  return duration > 480 ? 60 : duration > 360 ? 45 : 0;
}

/**
 * この勤務日から、打刻は出勤・退勤だけ。休憩は自動で引く（6時間超で45分、8時間超で60分）。
 * これより前の日は、実際に打刻した休憩のまま計算する（すでに出した給与を変えない）。
 * 休憩を取らなかった・長く取った日は、修正申請か店長の「直す」で休憩の分数を入れる（休憩開始・終了の組で残し、あればそちらを使う）。
 */
export const AUTO_BREAK_FROM = '2026-12-26';
export const autoBreakDay = (date: string | null | undefined): boolean => !!date && date >= AUTO_BREAK_FROM;
/** 画面や順番の確認に使う打刻。自動で引く日は、休憩の組を外して出勤・退勤だけにする */
export function shownPunches<T extends { kind: PunchKind }>(punches: T[], date: string): T[] {
  return autoBreakDay(date) ? punches.filter((p) => p.kind === 'in' || p.kind === 'out') : punches;
}
/** 入力された休憩（分）。入力がなければ null（＝自動） */
export function enteredBreak(punches: Punch[]): number | null {
  let open: number | null = null, total: number | null = null;
  for (const p of [...punches].sort((a, b) => a.minute - b.minute)) {
    if (p.kind === 'break_start') open ??= p.minute;
    else if (p.kind === 'break_end' && open !== null) { total = (total ?? 0) + p.minute - open; open = null; }
  }
  return total;
}
/** 休憩 n 分を、出勤〜退勤のまん中に置く（記録用の時刻。計算には長さだけを使う） */
export function placeBreak(inMin: number, outMin: number, n: number): [number, number] | null {
  if (n < 0 || outMin - inMin < n + 2) return null;
  const s = inMin + Math.floor((outMin - inMin - n) / 2);
  return [s, s + n];
}
/** 自動で引く日に、休憩開始を押したままになっているか（切り替えた日だけ起きる） */
export const openBreak = (punches: Punch[], date: string): boolean => autoBreakDay(date) && lastKind(punches) === 'break_start';
/** その日にいま押せる打刻 */
export function nextKinds(punches: Punch[], date: string): PunchKind[] {
  // 切り替えた日に、もう休憩開始を押していた人は、休憩終了も押せるようにする（退勤もできる）
  if (openBreak(punches, date)) return ['break_end', 'out'];
  return NEXT[lastKind(shownPunches(punches, date))].filter((k) => !(k === 'break_start' && autoBreakDay(date)));
}

/** 次に押せる打刻（退勤後はもう一度出勤できる） */
export const NEXT: Record<PunchKind | 'none', PunchKind[]> = {
  none: ['in'],
  in: ['break_start', 'out'],
  break_end: ['break_start', 'out'],
  break_start: ['break_end'],
  out: ['in'],
};
export function lastKind(punches: Punch[]): PunchKind | 'none' {
  const s = [...punches].sort((a, b) => a.minute - b.minute);
  return s.length ? s[s.length - 1].kind : 'none';
}
export function canPunch(punches: Punch[], kind: PunchKind): boolean {
  return NEXT[lastKind(punches)].includes(kind);
}

export interface Segment { start: number; end: number; breakMin: number; breaks: [number, number][]; live: boolean }
export type DayState = 'none' | 'before' | 'working' | 'break' | 'done' | 'missing' | 'absent';

export interface DaySummary {
  segments: Segment[];
  workMin: number;     // 実働（全区間の合計、休憩を除く）
  breakMin: number;
  breakAuto: boolean;  // 休憩を自動で引いた日（入力した休憩ではない）
  nightMin: number;    // 22:00〜翌5:00 の実働（時刻未確認の休憩は上限で仮計算）
  nightEstimated: boolean; // 休憩の時間帯未確認で深夜時間が変わり得る
  regularMin: number;  // 1日8時間までの実働
  overtimeMin: number; // 1日8時間を超えた実働
  state: DayState;
  firstIn: number | null;
  lastOut: number | null; // 最後の打刻が退勤のときだけ
  complete: boolean;      // 出勤があり、最後が退勤で閉じている
}

/**
 * 1日の打刻から実働を求める。出勤〜退勤を1区間とし、間違えて退勤→再出勤しても全区間を合計する。
 * @param now 今日の場合の現在時刻（分）。未退勤の区間は now までを勤務中として数える。過去日は null。
 */
export function summarizeDay(
  punches: Punch[],
  opts: { now?: number | null; plan?: { start: number; end: number } | null; isPast?: boolean; date?: string } = {},
): DaySummary {
  const auto = autoBreakDay(opts.date);
  const list = (auto ? shownPunches(punches, opts.date!) : [...punches]).sort((a, b) => a.minute - b.minute);
  const segments: Segment[] = [];
  let cur: Segment | null = null;
  let breakOpen: number | null = null;
  for (const p of list) {
    if (p.kind === 'in') {
      if (!cur) cur = { start: p.minute, end: p.minute, breakMin: 0, breaks: [], live: false };
    } else if (p.kind === 'break_start') {
      if (cur && breakOpen === null) breakOpen = p.minute;
    } else if (p.kind === 'break_end') {
      if (cur && breakOpen !== null) { cur.breakMin += p.minute - breakOpen; cur.breaks.push([breakOpen, p.minute]); breakOpen = null; }
    } else if (p.kind === 'out') {
      if (cur) {
        if (breakOpen !== null) { cur.breakMin += p.minute - breakOpen; cur.breaks.push([breakOpen, p.minute]); breakOpen = null; }
        cur.end = p.minute;
        segments.push(cur);
        cur = null;
      }
    }
  }
  const onBreak = !!cur && (breakOpen !== null || (auto && !opts.isPast && openBreak(punches, opts.date!)));
  const now = opts.now ?? null;
  if (cur && now !== null && !opts.isPast) {
    if (breakOpen !== null) { cur.breakMin += Math.max(0, now - breakOpen); cur.breaks.push([breakOpen, Math.max(breakOpen, now)]); }
    cur.end = Math.max(cur.start, now);
    cur.live = true;
    segments.push(cur);
  }
  let workMin = segments.reduce((a, s) => a + Math.max(0, s.end - s.start - s.breakMin), 0);
  let breakMin = segments.reduce((a, s) => a + s.breakMin, 0);
  let breakAuto = false;
  if (auto) {
    const entered = enteredBreak(punches);
    breakAuto = entered === null;
    // 一度退勤して戻った日は、抜けていた時間も休憩に数える（引きすぎない）
    const gap = segments.reduce((a, s, i) => a + (i ? Math.max(0, s.start - segments[i - 1].end) : 0), 0);
    breakMin = Math.min(workMin, entered ?? Math.max(0, autoBreak(workMin) - gap));
    workMin -= breakMin;
  }
  // 自動休憩日の休憩は分数だけの申請もある。仮時刻を実際の深夜休憩と断定しない。
  // 休憩位置が不明なら過少支給を避ける上限で計算し、管理者に確認を促す。
  const rawNight = segments.reduce((a,s)=>a+nightOverlap(s.start,s.end),0);
  const knownNightBreak = auto ? 0 : segments.reduce((a,s)=>a+s.breaks.reduce((b,[x,y])=>b+nightOverlap(x,y),0),0);
  const nightMin = Math.max(0, Math.min(workMin,rawNight-knownNightBreak));
  const nightEstimated = auto && breakMin > 0 && nightMin > Math.max(0,rawNight-breakMin);
  const firstInP = list.find((p) => p.kind === 'in') ?? null;
  const last = list.length ? list[list.length - 1] : null;
  const closed = !!last && last.kind === 'out' && !!firstInP;

  let state: DayState = 'none';
  if (firstInP) state = closed ? 'done' : onBreak ? 'break' : opts.isPast ? 'missing' : 'working';
  else if (opts.plan) state = opts.isPast || (now !== null && now > opts.plan.start + 30) ? 'absent' : 'before';

  return {
    segments,
    workMin,
    breakMin,
    breakAuto,
    nightMin, nightEstimated,
    regularMin: Math.min(workMin, DAILY_LIMIT),
    overtimeMin: Math.max(0, workMin - DAILY_LIMIT),
    state,
    firstIn: firstInP ? firstInP.minute : null,
    lastOut: closed ? last!.minute : null,
    complete: closed,
  };
}

/** 指定日に適用される時給 */
export function wageAt(rates: WageRate[], date: string): number | null {
  let w: number | null = null;
  for (const r of [...rates].sort((a, b) => a.effective_from.localeCompare(b.effective_from))) {
    if (r.effective_from <= date) w = r.hourly;
  }
  if (w === null && rates.length) {
    // 適用開始日より前の日付は最初の時給を使う（入社前のデータなど）
    w = [...rates].sort((a, b) => a.effective_from.localeCompare(b.effective_from))[0].hourly;
  }
  return w;
}
export function minWageAt(list: MinWage[], date: string): number {
  let w = 0;
  for (const m of [...list].sort((a, b) => a.effective_from.localeCompare(b.effective_from))) if (m.effective_from <= date) w = m.hourly;
  return w;
}

/** 人件費＝時給×実働時間（休憩を除いた時間）。深夜・残業の割増や交通費は入れない。円未満は四捨五入。
 *  （給与の支給額は給与報告フォームの計算式で別に計算する） */
export function laborCost(workMin: number, hourly: number) {
  return Math.round((Math.max(0, workMin) / 60) * hourly);
}

/**
 * シフト予定 1 件の実働と人件費。
 * アプリで入れたシフトは、開始〜終了から休憩を自動控除（6時間超で45分、8時間超で60分）。
 * 時間帯つきのシフト（parts：スマレジから取り込んだもの）は、書いてある時間帯の長さの合計（休憩を引かない。間の時間は入れない）。
 */
export function planCost(shift: { start: number; end: number; parts?: [number, number][] | null }, hourly: number) {
  const workMin = shift.parts && shift.parts.length
    ? shift.parts.reduce((a, [s, e]) => a + Math.max(0, e - s), 0)
    : Math.max(0, shift.end - shift.start - autoBreak(shift.end - shift.start));
  const breakMin = Math.max(0, shift.end - shift.start - workMin);
  return { workMin, breakMin, total: laborCost(workMin, hourly) };
}

export interface ReportRow {
  staffId: number; // 同姓同名・分割時給の行でも本人を一意に照合する
  store: string; name: string; employment: string; days: number;
  regularMin: number; overtimeMin: number; hourly: number;
  nightMin?: number; // 割増の対象分（通常・残業の実働には既に含まれる）
  nightEstimated?: boolean;
  commuteMeans: string | null; transport: number;
  /** その時給で働いた最初と最後の日（月の途中で時給が変わった人の行を見分ける） */
  firstDate?: string; lastDate?: string;
}

/**
 * 給与報告フォームの1行を作る。月の途中で時給が変わった人は時給ごとに行を分ける。
 * 退勤で閉じていない日は含めず、warnings に入れる。
 */
export function buildReportRows(input: {
  staff: { id: number; name: string; store: string; employment: string; transport: number; commuteMeans: string | null; rates: WageRate[] }[];
  days: { staffId: number; date: string; punches: Punch[] }[];
}): { rows: ReportRow[]; warnings: { staffId: number; name: string; date: string }[] } {
  const rows: ReportRow[] = [];
  const warnings: { staffId: number; name: string; date: string }[] = [];
  for (const st of input.staff) {
    const groups = new Map<number, { days: number; reg: number; ot: number; night: number; nightEstimated: boolean; first: string; last: string }>();
    for (const d of input.days.filter((x) => x.staffId === st.id).sort((a, b) => a.date.localeCompare(b.date))) {
      if (!d.punches.some((p) => p.kind === 'in')) continue;
      const s = summarizeDay(d.punches, { isPast: true, date: d.date });
      if (!s.complete) { warnings.push({ staffId: st.id, name: st.name, date: d.date }); continue; }
      const w = wageAt(st.rates, d.date);
      if (w === null) { warnings.push({ staffId: st.id, name: st.name, date: d.date }); continue; }
      const g = groups.get(w) ?? { days: 0, reg: 0, ot: 0, night: 0, nightEstimated: false, first: d.date, last: d.date };
      g.last = d.date;
      g.days++; g.reg += s.regularMin; g.ot += s.overtimeMin;
      if(d.date >= NIGHT_PAY_FROM) { g.night += s.nightMin; g.nightEstimated ||= s.nightEstimated; }
      groups.set(w, g);
    }
    // 通勤手当はフォームの式で「日額×その行の出勤日数」になるので、時給ごとに分けたどの行にも日額を入れる
    for (const [hourly, g] of groups) {
      rows.push({
        staffId: st.id, store: st.store, name: st.name, employment: st.employment, days: g.days,
        regularMin: g.reg, overtimeMin: g.ot, hourly,
        ...(g.night>0 ? {nightMin:g.night, ...(g.nightEstimated?{nightEstimated:true}:{})} : {}),
        commuteMeans: st.transport ? st.commuteMeans ?? '電車' : null,
        transport: st.transport,
        ...(groups.size > 1 ? { firstDate: g.first, lastDate: g.last } : {}),
      });
    }
  }
  return { rows, warnings };
}

/** 時給×25%×深夜時間。残業割増と重なる場合にも別々に加算する。円未満四捨五入。 */
export const nightPremium = (r: Pick<ReportRow,'hourly'|'nightMin'>) => Math.round(r.hourly * 0.25 * ((r.nightMin ?? 0)/60));

/** フォームの計算式と同じ総支給額（確認表示用） */
export function reportGross(r: ReportRow): number {
  const h = Math.floor(r.regularMin / 60), m = r.regularMin % 60;
  const oh = Math.floor(r.overtimeMin / 60), om = r.overtimeMin % 60;
  const base = Math.round((h + m / 60) * r.hourly);
  const ot = Math.round(Math.round(r.hourly * 1.25 * 1000) / 1000 * (oh + om / 60));
  return base + ot + nightPremium(r) + r.transport * r.days;
}

/**
 * 打刻の勤務日を決める（深夜営業向け）。
 * 5:00 より前で、前日の勤務がまだ退勤していなければ「前日の続き」として前日の 24時以降（例：1:30 → 25:30）にする。
 */
export function decideWorkDay(now: { date: string; minute: number }, prevDate: string, prevLast: PunchKind | 'none', boundary = 5 * 60): { date: string; minute: number } {
  if (now.minute < boundary && prevLast !== 'none' && prevLast !== 'out') return { date: prevDate, minute: now.minute + 1440 };
  return now;
}
