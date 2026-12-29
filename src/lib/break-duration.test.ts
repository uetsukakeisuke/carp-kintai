import {describe,it,expect} from 'vitest';
import {actualBreakMax,allocateBreakDuration,validateBreakPairs,validBreakRequest,requestedWork} from './break-duration';
import {enteredBreak,summarizeDay,type Punch} from './calc';
import {attendancePunches} from './attendance-bulk';
import {reqLabels} from '../components/PunchLog';
const p=(kind:Punch['kind'],minute:number):Punch=>({kind,minute});
const date='2026-12-29';
const single=[p('in',540),p('out',1080)];
describe('実績の長時間休憩',()=>{
 it.each([0,181,240,360,538])('連続勤務で1分単位の休憩 %i 分を正確に計算',n=>{
   const b=allocateBreakDuration(single,n)!;
   expect(validateBreakPairs(single,b)).toBe(true);
   expect(enteredBreak(b)).toBe(n);
   expect(summarizeDay([...single,...b],{date,isPast:true})).toMatchObject({workMin:540-n,breakMin:n,breakAuto:false});
   expect(single).toEqual([p('in',540),p('out',1080)]);
 });
 it.each([-1,539,540,1.5,NaN,Infinity])('無効な分数 %i を拒否',n=>expect(allocateBreakDuration(single,n)).toBeNull());
 it('退勤未確定・予定だけでは数値の上限を出さない',()=>{
   expect(actualBreakMax([p('in',540)])).toBeNull();
   expect(allocateBreakDuration([p('in',540)],0)).toBeNull();
 });
 it('分割勤務は実績区間の合計のみ、退勤済みの空白は二重控除しない',()=>{
   const ps=[p('in',540),p('out',720),p('in',840),p('out',1140)];
   const b=allocateBreakDuration(ps,240)!;
   expect(b).toHaveLength(4);
   expect(validateBreakPairs(ps,b)).toBe(true);
   expect(actualBreakMax(ps)).toBe(476);
   expect(enteredBreak(b)).toBe(240);
   expect(summarizeDay([...ps,...b],{date,isPast:true}).workMin).toBe(240);
   expect(allocateBreakDuration(ps,477)).toBeNull();
   expect(validateBreakPairs(ps,[p('break_start',600),p('break_end',900)])).toBe(false);
   expect(reqLabels(b,date)).toEqual([['休憩','240分']]);
 });
 it('実際の出退勤変更を加味して、置き換えた時刻で再検証',()=>{
   const req=[p('out',800),...allocateBreakDuration(single,240)!];
   expect(validBreakRequest(single,req)).toBe(false);
   expect(actualBreakMax(requestedWork(single,req))).toBe(258);
 });
 it('不完全、重複、逆順、区間外の休憩申請を拒否する',()=>{
   expect(validBreakRequest(single,[p('break_start',700)])).toBe(false);
   expect(validBreakRequest(single,[p('break_start',700),p('break_end',700),p('break_start',700),p('break_end',700)])).toBe(false);
   expect(validBreakRequest(single,[p('break_start',700),p('break_end',699)])).toBe(false);
   expect(validBreakRequest(single,[p('break_start',540),p('break_end',780)])).toBe(false);
   expect(validBreakRequest(single,[p('break_start',-1),p('break_end',-1)])).toBe(true);
 });
 it('明示的な一括入力は元から長時間休憩に対応、勤務実績を正確に算出',()=>{
   const base={start:540,end:1080,breakMode:'actual' as const,breakStart:600,breakEnd:840,reason:'TEST',confirmed:true};
   const ps=attendancePunches(date,base)!;
   expect(summarizeDay(ps,{date,isPast:true}).workMin).toBe(300);
   expect(attendancePunches(date,{...base,breakEnd:1080})).toBeNull();
 });
});
