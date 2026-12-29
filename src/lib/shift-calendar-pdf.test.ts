import {describe,it,expect} from 'vitest';
import {calendarMonth,makeCalendarModel,cleanCalendarText,type CalendarShift} from './shift-calendar-pdf-model';
import {renderShiftCalendarPDF,CalendarOverflowError} from './shift-calendar-pdf';
import {getDocumentProxy,extractText} from 'unpdf';
const shift=(date:string,staff_id=1,parts:CalendarShift['parts']=null):CalendarShift=>({staff_id, name:'架空社員'+staff_id,work_date:date,start_min:540,end_min:1020,parts});
const model=(ym:string,shifts:CalendarShift[]=[],tasks:{work_date:string;title:string;at_min:number|null}[]=[])=>makeCalendarModel({ym,store:'架空工房',asOf:'2026-12-30 07:50',changed:false,shifts,tasks,slots:[]});
describe('確定シフトカレンダーモデル',()=>{
 it('月曜日開始・6週の月と閏年',()=>{expect(calendarMonth('2027-05')).toMatchObject({offset:5,count:31});expect(model('2027-05').weeks).toBe(6);expect(calendarMonth('2028-02')?.count).toBe(29);});
 it('不正年月拒否',()=>{for(const ym of ['2027-00','2027-13','2027-1','hello','0000-01'])expect(calendarMonth(ym)).toBeNull();});
 it('予定人数・勤務日・延べ人日・月計は休憩控除と分割を反映',()=>{
  const m=model('2027-01',[shift('2027-01-01'),shift('2027-01-02',1,[[540,720],[780,1020]]),shift('2027-01-02',2)]);
  expect(m).toMatchObject({people:2,dates:2,staffDays:3,minutes:1290});
  expect(m.days[1].staff[0].times).toEqual(['9:00-12:00','13:00-17:00']);
 });
 it('同一人物の同日重複は止める',()=>expect(()=>model('2027-01',[shift('2027-01-01'),shift('2027-01-01')])).toThrow());
 it('重複時間の不足は二重計上しない',()=>{
  const m=makeCalendarModel({ym:'2027-01',store:'架空',asOf:'今',changed:false,shifts:[shift('2027-01-01')],tasks:[],slots:[{id:1,work_date:'2027-01-01',start_min:540,end_min:720,capacity:1,label:'A'},{id:2,work_date:'2027-01-01',start_min:540,end_min:720,capacity:1,label:'B'}]});
  expect(m).toMatchObject({missingSlots:1,missingPeople:1});expect(m.days[0].shortages).toEqual([{time:'9:00-12:00',missing:1}]);
 });
 it('シフトなしの日の不足も表示対象',()=>{
  const m=makeCalendarModel({ym:'2027-01',store:'架空',asOf:'今',changed:false,shifts:[],tasks:[],slots:[{id:1,work_date:'2027-01-02',start_min:540,end_min:720,capacity:2,label:'A'}]});
  expect(m.days[1].shortages[0].missing).toBe(2);expect(m.people).toBe(0);
 });
 it('制御記号を除く',()=>expect(cleanCalendarText('  A\u0000\n\u202E業務  ')).toBe('A 業務'));
});
describe('実ファイルPDF生成',()=>{
 it('6週の月・日本語埋込・長文の安全な省略・1ページ',async()=>{
  const m=model('2027-05',[shift('2027-05-31',1,[[540,720],[780,1020]])],[{work_date:'2027-05-31',title:'納品準備'.repeat(60),at_min:600}]);
  const pdf=await renderShiftCalendarPDF(m);
  expect(pdf.subarray(0,5).toString()).toBe('%PDF-');
  expect(pdf.toString('latin1')).toContain('/FontFile2');
  const p=await getDocumentProxy(new Uint8Array(pdf));
  expect(p.numPages).toBe(1);
  const {text}=await extractText(p,{mergePages:true});
  expect(text).toContain('架空社員1');expect(text).toContain('9:00-12:00');expect(text).toContain('13:00-17:00');
  expect(text).toContain('予定なし');expect(text).toContain('続きは予定表');
 },30000);
 it('過密勤務で人名省略せず明示エラー',async()=>{
  const m=model('2027-05',Array.from({length:18},(_,i)=>shift('2027-05-31',i+1,[[540,600],[620,660],[780,1020]])));
  await expect(renderShiftCalendarPDF(m)).rejects.toBeInstanceOf(CalendarOverflowError);
 },30000);
});
