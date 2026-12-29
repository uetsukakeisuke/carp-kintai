import { describe, expect, it } from 'vitest';
import { dailyLimit, isProvisionalOut, allowedActualPunches } from './work-rules';
import { summarizeDay, buildReportRows, type Punch } from './calc';
import { findAnomalies } from './anomaly';
const D = '2026-12-29';
const p = (kind: Punch['kind'], minute: number) => ({ kind, minute });
describe('1日の勤務上限と仮退勤の確認', () => {
  it('4時間、6時間、8時間で警告し、法定休憩の自動控除を実休憩とみなさない', () => {
    const ps = [p('in', 540)];
    expect(dailyLimit(ps, 779, D).kind).toBe('none');
    expect(dailyLimit(ps, 780, D).kind).toBe('notice');
    expect(dailyLimit(ps, 899, D).kind).toBe('notice');
    expect(dailyLimit(ps, 900, D)).toEqual({kind:'warning',workMin:360,estimated:false});
    expect(dailyLimit(ps, 1019, D).kind).toBe('warning');
    expect(dailyLimit(ps, 1020, D)).toEqual({kind:'stop',workMin:480,estimated:true});
    expect(summarizeDay(ps,{now:1020,date:D}).workMin).toBe(435);
  });
  it('同日の分割勤務を合算し、中抜けを勤務に含めない', () => {
    const ps = [p('in',540),p('out',780),p('in',840)];
    expect(dailyLimit(ps,1050,D).kind).toBe('warning');
    expect(dailyLimit(ps,1080,D)).toEqual({kind:'stop',workMin:480,estimated:false});
    expect(dailyLimit([...ps,p('out',1080)],1200,D).kind).toBe('none');
  });
  it('実際に確認した休憩を引く。予定休憩だけとは区別する', () => {
    const ps = [p('in',540),p('break_start',720),p('break_end',780)];
    expect(dailyLimit(ps,1020,D)).toEqual({kind:'warning',workMin:420,estimated:false});
    expect(dailyLimit(ps,1050,D).kind).toBe('warning');
    expect(dailyLimit(ps,1080,D).kind).toBe('stop');
  });
  it('自動休憩日でも休憩打刻中には勤務終了警告を出さない', () => {
    expect(dailyLimit([p('in',540),p('break_start',900)],1200,D).kind).toBe('none');
  });
  it('仮退勤を実際の打刻・確認済みの記録と区別し、実退勤を許可する', () => {
    const auto = {...p('out',1080),via:'auto',original_minute:null};
    expect(isProvisionalOut(auto)).toBe(true);
    expect(isProvisionalOut({...auto,original_minute:1080})).toBe(false);
    expect(allowedActualPunches([p('in',540),auto],D)).toContain('out');
    expect(allowedActualPunches([p('in',540),p('out',1080)],D)).not.toContain('out');
  });
  it('退勤の修正で8時間超も給与計算にそのまま残る', () => {
    const actual = [p('in',540),p('break_start',720),p('break_end',780),p('out',1140)];
    const sum = summarizeDay(actual,{date:D,isPast:true});
    expect(sum.workMin).toBe(540);
    expect(sum.overtimeMin).toBe(60);
    const {rows} = buildReportRows({
      staff:[{id:1,name:'TEST',store:'Test',employment:'test',transport:0,commuteMeans:null,rates:[{effective_from:D,hourly:1200}]}],
      days:[{staffId:1,date:D,punches:actual}],
    });
    expect(rows[0].overtimeMin).toBe(60);
  });
  it('実績未確認の仮退勤は給与前の要対応として検出する', () => {
    const punches: (Punch & { staff_id: number; work_date: string; via?: string; original_minute?: number | null })[] = [p('in',540),{...p('out',1080),via:'auto',original_minute:null}].map(x=>({...x,staff_id:1,work_date:D}));
    const run = () => findAnomalies({punches,shifts:[],from:D,to:D,today:'2026-12-30'});
    expect(run().find(f=>f.code==='auto')?.level).toBe('bad');
    punches[1].original_minute = 1080;
    expect(run().some(f=>f.code==='auto')).toBe(false);
  });
});
