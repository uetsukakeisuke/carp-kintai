import {describe,it,expect} from 'vitest';
import {attendancePunches,validateAttendanceBulk,type AttendanceInput} from './attendance-bulk';
import {summarizeDay} from './calc';
const now={date:'2026-12-29',minute:900};
const targets=[{staffId:2,date:'2026-12-27'},{staffId:1,date:'2026-12-25'}];
const input:AttendanceInput={start:540,end:1020,breakMode:'actual',breakStart:720,breakEnd:780,reason:'架空テスト実績',confirmed:true};
describe('勤怠一括登録の入力検査',()=>{
 it('スタッフ複数・日付複数を許可、ロック順に並べる',()=>expect(validateAttendanceBulk(1,targets,input,now)?.targets).toEqual([...targets].reverse()));
 it.each([null,[],[targets[0]],[targets[0],targets[0]],[{...targets[0],date:'2026-11-29'},targets[1]],[{...targets[0],date:'2026-12-29'},targets[1]],[{...targets[0],date:'2026-12-30'},targets[1]],[{...targets[0],date:'2026-12-00'},targets[1]],[{...targets[0],staffId:0},targets[1]]])('不正な対象を拒否 %j', x=>expect(validateAttendanceBulk(1,x,input,now)).toBeNull());
 it.each([{confirmed:false},{reason:''},{reason:'x'.repeat(201)},{start:-1},{end:1741},{end:540},{breakStart:540},{breakEnd:1020},{breakEnd:720},{breakMode:''}])('不正な入力を拒否 %j',x=>expect(validateAttendanceBulk(1,targets,{...input,...x},now)).toBeNull());
 it('休憩実績1時間・実働7時間は自動休憩切り替え前後で一致',()=>{for(const date of ['2026-12-25','2026-12-27']){const p=attendancePunches(date,input)!;expect(summarizeDay(p,{date,isPast:true})).toMatchObject({complete:true,workMin:420,breakMin:60,breakAuto:false});}});
 it('休憩なし確認は自動休憩日でも0分、未確認時は拒否',()=>{const p=attendancePunches('2026-12-27',{...input,breakMode:'none'})!;expect(summarizeDay(p,{date:'2026-12-27',isPast:true})).toMatchObject({workMin:480,breakMin:0,breakAuto:false});});
 it('まだ到来していない翌日退勤を拒否',()=>expect(validateAttendanceBulk(1,[{staffId:1,date:'2026-12-28'},{staffId:2,date:'2026-12-28'}],{...input,start:1200,end:1650,breakMode:'none'},{...now,minute:100})).toBeNull());
});
