import { describe, expect, it } from 'vitest';
import { decideWorkDay, buildReportRows, canPunch, laborCost, minWageAt, planCost, reportGross, summarizeDay, wageAt, type Punch } from './calc';

const P = (kind: Punch['kind'], hm: string): Punch => {
  const [h, m] = hm.split(':').map(Number);
  return { kind, minute: h * 60 + m };
};

describe('summarizeDay', () => {
  it('通常の勤務：休憩を引いた実働', () => {
    const s = summarizeDay([P('in', '9:00'), P('break_start', '12:00'), P('break_end', '12:45'), P('out', '18:00')], { isPast: true });
    expect(s.workMin).toBe(8 * 60 + 15);
    expect(s.breakMin).toBe(45);
    expect(s.regularMin).toBe(480);
    expect(s.overtimeMin).toBe(15);
    expect(s.state).toBe('done');
    expect(s.complete).toBe(true);
  });

  it('間違えて退勤→もう一度出勤：全区間の合計（空き時間は含めない）', () => {
    const s = summarizeDay(
      [P('in', '9:00'), P('out', '10:00'), P('in', '10:10'), P('break_start', '12:00'), P('break_end', '12:45'), P('out', '15:00')],
      { isPast: true },
    );
    expect(s.segments).toHaveLength(2);
    expect(s.workMin).toBe(60 + 245); // 5時間5分
    expect(s.complete).toBe(true);
    expect(s.firstIn).toBe(540);
    expect(s.lastOut).toBe(900);
  });

  it('再出勤のまま退勤していない過去日は「退勤の打刻なし」', () => {
    const s = summarizeDay([P('in', '9:00'), P('out', '10:00'), P('in', '10:10')], { isPast: true });
    expect(s.state).toBe('missing');
    expect(s.complete).toBe(false);
    expect(s.workMin).toBe(60);
  });

  it('今日勤務中は現在時刻までを数える', () => {
    const s = summarizeDay([P('in', '9:00'), P('break_start', '12:00')], { now: 12 * 60 + 30 });
    expect(s.state).toBe('break');
    expect(s.workMin).toBe(180);
  });

  it('深夜：22時以降の実働。深夜帯の休憩は差し引く', () => {
    const s = summarizeDay([P('in', '18:00'), P('break_start', '22:30'), P('break_end', '23:00'), { kind: 'out', minute: 25 * 60 }], { isPast: true });
    expect(s.nightMin).toBe(3 * 60 - 30);
    expect(s.workMin).toBe(7 * 60 - 30);
  });

  it('予定があって打刻がない過去日は未出勤', () => {
    expect(summarizeDay([], { isPast: true, plan: { start: 540, end: 900 } }).state).toBe('absent');
  });
});

describe('canPunch', () => {
  it('退勤後はもう一度出勤できる', () => {
    expect(canPunch([P('in', '9:00'), P('out', '10:00')], 'in')).toBe(true);
    expect(canPunch([P('in', '9:00'), P('out', '10:00')], 'out')).toBe(false);
  });
  it('休憩中は休憩終了だけ', () => {
    const l = [P('in', '9:00'), P('break_start', '12:00')];
    expect(canPunch(l, 'break_end')).toBe(true);
    expect(canPunch(l, 'out')).toBe(false);
    expect(canPunch(l, 'in')).toBe(false);
  });
  it('出勤前は出勤だけ', () => {
    expect(canPunch([], 'in')).toBe(true);
    expect(canPunch([], 'out')).toBe(false);
  });
});

describe('時給・最低賃金', () => {
  const rates = [{ effective_from: '2026-04-01', hourly: 1150 }, { effective_from: '2026-11-16', hourly: 1180 }];
  it('適用開始日で切り替わる', () => {
    expect(wageAt(rates, '2026-11-15')).toBe(1150);
    expect(wageAt(rates, '2026-11-16')).toBe(1180);
    expect(wageAt(rates, '2026-03-01')).toBe(1150);
  });
  it('京都府の最低賃金', () => {
    const mw = [{ effective_from: '2025-11-21', hourly: 1122 }, { effective_from: '2026-11-16', hourly: 1180 }];
    expect(minWageAt(mw, '2026-11-15')).toBe(1122);
    expect(minWageAt(mw, '2026-12-01')).toBe(1180);
  });
});

describe('人件費', () => {
  it('人件費＝時給×実働時間（深夜・残業の割増や交通費は入れない）', () => {
    const c = planCost({ start: 18 * 60, end: 23 * 60 }, 1200); // 5時間・休憩なし・22時以降を含む
    expect(c).toEqual({ workMin: 300, breakMin: 0, total: 6000 });
    const long = planCost({ start: 9 * 60, end: 19 * 60 }, 1180); // 10時間 → 休憩60分 → 実働9時間（8時間超の分も割増なし）
    expect(long).toEqual({ workMin: 540, breakMin: 60, total: 10620 });
    expect(planCost({ start: 10 * 60, end: 17 * 60 }, 1150).workMin).toBe(375); // 7時間 → 休憩45分
    // 時間帯に分かれたシフト：間の時間は入れない（スマレジの「08:45〜10:15・10:30〜12:00・13:15〜14:45」）
    const split = planCost({ start: 525, end: 885, parts: [[525, 615], [630, 720], [795, 885]] }, 1200);
    expect(split.workMin).toBe(270);
    expect(split.breakMin).toBe(90);
    expect(split.total).toBe(5400);
    // スマレジから取り込んだ「10:00〜18:00」（時間帯つき）は書いてあるとおり8時間（休憩を引かない）
    expect(planCost({ start: 600, end: 1080, parts: [[600, 1080]] }, 1200).workMin).toBe(480);
    expect(planCost({ start: 600, end: 1080 }, 1200).workMin).toBe(435); // アプリで入れた同じ時間は45分引く
  });
  it('円未満は四捨五入', () => {
    expect(laborCost(50, 1150)).toBe(958); // 958.33…
    expect(laborCost(0, 1200)).toBe(0);
  });
});

describe('給与報告の行', () => {
  const staff = [{ id: 1, name: '佐藤 美咲', store: 'お酒の水族館', employment: 'ﾊﾟｰﾄ', transport: 300, commuteMeans: '電車', rates: [{ effective_from: '2026-01-01', hourly: 1150 }, { effective_from: '2026-11-16', hourly: 1180 }] }];
  it('月の途中で時給が変わると行が分かれ、通勤手当の日額はどの行にも入る（日額×その行の日数）', () => {
    const days = [
      { staffId: 1, date: '2026-11-10', punches: [P('in', '10:00'), P('out', '15:00')] },
      { staffId: 1, date: '2026-11-20', punches: [P('in', '10:00'), P('out', '19:30'), ] },
      { staffId: 1, date: '2026-11-21', punches: [P('in', '10:00')] },
    ];
    const { rows, warnings } = buildReportRows({ staff, days });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ staffId: 1, hourly: 1150, days: 1, regularMin: 300, transport: 300, commuteMeans: '電車' });
    expect(rows[1]).toMatchObject({ staffId: 1, hourly: 1180, days: 1, regularMin: 480, overtimeMin: 90, transport: 300, commuteMeans: '電車' });
    expect(warnings).toEqual([{ staffId: 1, name: '佐藤 美咲', date: '2026-11-21' }]);
    expect(reportGross(rows[0])).toBe(5750 + 300);
    expect(reportGross(rows[1])).toBe(9440 + Math.round(1475 * 1.5) + 300);
  });
});

describe('深夜営業：日付をまたぐ勤務', () => {
  it('前日 20:00 出勤で未退勤なら、翌 1:30 の退勤は前日の 25:30', () => {
    expect(decideWorkDay({ date: '2026-12-05', minute: 90 }, '2026-12-04', 'in')).toEqual({ date: '2026-12-04', minute: 1530 });
  });
  it('前日に退勤済みなら、早朝の打刻はその日のもの', () => {
    expect(decideWorkDay({ date: '2026-12-05', minute: 270 }, '2026-12-04', 'out')).toEqual({ date: '2026-12-05', minute: 270 });
  });
  it('5:00 以降は常にその日', () => {
    expect(decideWorkDay({ date: '2026-12-05', minute: 310 }, '2026-12-04', 'in')).toEqual({ date: '2026-12-05', minute: 310 });
  });
  it('日付をまたいだ勤務の実働と深夜時間', () => {
    const s = summarizeDay([{ kind: 'in', minute: 20 * 60 }, { kind: 'out', minute: 1530 }], { isPast: true });
    expect(s.workMin).toBe(330);
    expect(s.nightMin).toBe(210);
  });
});

import { AUTO_BREAK_FROM, enteredBreak, nextKinds, placeBreak } from './calc';
import { workAlert } from './work-rules';
describe('休憩を自動で引く日（12/26〜）', () => {
  const D = AUTO_BREAK_FROM, OLD = '2026-12-25';
  const day = (...x: Punch[]) => summarizeDay(x, { isPast: true, date: D });
  it('6時間ちょうどは引かない、超えたら45分、8時間を超えたら60分', () => {
    expect(day(P('in', '9:00'), P('out', '15:00'))).toMatchObject({ workMin: 360, breakMin: 0 });
    expect(day(P('in', '9:00'), P('out', '16:00'))).toMatchObject({ workMin: 375, breakMin: 45, breakAuto: true });
    expect(day(P('in', '9:00'), P('out', '17:00'))).toMatchObject({ workMin: 435, breakMin: 45 });
    expect(day(P('in', '9:00'), P('out', '18:00'))).toMatchObject({ workMin: 480, breakMin: 60, overtimeMin: 0 });
  });
  it('前の日までは打刻した休憩のまま（出した給与を変えない）', () => {
    expect(summarizeDay([P('in', '9:00'), P('out', '18:00')], { isPast: true, date: OLD })).toMatchObject({ workMin: 540, breakMin: 0 });
  });
  it('入力した休憩（なし・30分）があればそちらを使う', () => {
    expect(day(P('in', '9:00'), P('break_start', '12:00'), P('break_end', '12:00'), P('out', '17:00'))).toMatchObject({ workMin: 480, breakMin: 0, breakAuto: false });
    expect(day(P('in', '9:00'), P('break_start', '12:00'), P('break_end', '12:30'), P('out', '17:00'))).toMatchObject({ workMin: 450, breakMin: 30 });
  });
  it('中抜けの時間は休憩に数え、引きすぎない', () => {
    expect(day(P('in', '9:00'), P('out', '12:00'), P('in', '13:00'), P('out', '17:00'))).toMatchObject({ workMin: 420, breakMin: 0 });
  });
  it('押せるのは出勤・退勤だけ。給与報告にも入る', () => {
    expect(nextKinds([P('in', '9:00')], D)).toEqual(['out']);
    expect(nextKinds([P('in', '9:00')], OLD)).toEqual(['break_start', 'out']);
    expect(nextKinds([P('in', '9:00'), P('break_start', '12:00')], OLD)).toEqual(['break_end']);
    const r = buildReportRows({ staff: [{ id: 1, name: 'A', store: 'S', employment: 'x', transport: 0, commuteMeans: null, rates: [{ effective_from: '2020-01-01', hourly: 1000 }] }],
      days: [{ staffId: 1, date: OLD, punches: [P('in', '9:00'), P('out', '16:00')] }, { staffId: 1, date: D, punches: [P('in', '9:00'), P('out', '16:00')] }] });
    expect(r.rows[0].regularMin).toBe(420 + 375);
  });
  it('休憩の置き場所と長さ', () => {
    expect(placeBreak(540, 1020, 30)).toEqual([765, 795]);
    expect(placeBreak(540, 560, 30)).toBeNull();
    expect(enteredBreak([P('in', '9:00')])).toBeNull();
  });
  it('切り替えた日に休憩中・休憩済みだった人', () => {
    const on = [P('in', '9:00'), P('break_start', '12:00')];
    expect(nextKinds(on, D)).toEqual(['break_end', 'out']);
    expect(summarizeDay(on, { now: 750, date: D }).state).toBe('break');
    expect(workAlert(on, 1200, D).kind).toBe('none');
    const back = [...on, P('break_end', '12:50')];
    expect(nextKinds(back, D)).toEqual(['out']);
    expect(day(...back, P('out', '18:00'))).toMatchObject({ breakMin: 50, workMin: 490, breakAuto: false });
    expect(workAlert(back, 15 * 60 + 10, D).kind).toBe('none');
    // 休憩開始を押したまま退勤：自動の休憩で計算
    expect(day(...on, P('out', '18:00'))).toMatchObject({ breakMin: 60, workMin: 480, state: 'done' });
  });
  it('9時〜18時の人を17時に退勤させない（自動退勤は出勤から9時間）', () => {
    const p = [P('in', '9:00')];
    expect(workAlert(p, 17 * 60, D)).toMatchObject({ kind: 'break', outAt: 1080 });
    expect(workAlert(p, 18 * 60, D)).toEqual({ kind: 'auto_out', at: 1080 });
    expect(workAlert(p, 17 * 60, OLD)).toEqual({ kind: 'auto_out', at: 1020 });
  });
});
