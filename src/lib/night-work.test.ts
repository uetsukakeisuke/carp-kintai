import {describe,it,expect} from 'vitest';
import {buildReportRows,decideWorkDay,nightPremium,nightWarningAt,nextKinds,reportGross,summarizeDay,type Punch} from './calc';
import {findAnomalies} from './anomaly';
const D='2027-01-01';
const p=(kind:Punch['kind'],minute:number):Punch=>({kind,minute});
const sum=(punches:Punch[],date=D)=>summarizeDay(punches,{date,isPast:true});
const split=[p('in',600),p('out',660),p('in',1140),p('out',1560)];
const staff=[{id:1,name:'架空',store:'架空',employment:'パート',transport:0,commuteMeans:null,rates:[{effective_from:'2026-01-01',hourly:1200}]}];
describe('深夜警告と給与報告',()=>{
 it('10〜11時＋19〜翌2時：中抜け重複控除なし・再出勤・前日25時以降の記録',()=>{
   expect(nextKinds(split.slice(0,2),D)).toContain('in');
   expect(decideWorkDay({date:'2027-01-02',minute:120},D,'in')).toEqual({date:D,minute:1560});
   expect(sum(split)).toMatchObject({workMin:480,regularMin:480,overtimeMin:0,breakMin:0,nightMin:240,nightEstimated:false,complete:true});
 });
 it('午前3:30から出勤した日も深夜時間を拾う',()=>{
   expect(sum([p('in',210),p('out',270)])).toMatchObject({workMin:60,nightMin:60,nightEstimated:false});
 });
 it('深夜境界・事前警告',()=>{
   for(const m of [0,299,1320,1440,1739]) expect(nightWarningAt(m)).toBe(true);
   for(const m of [300,1319,1740]) expect(nightWarningAt(m)).toBe(false);
   expect(nightWarningAt(1290,30)).toBe(true);
   expect(nightWarningAt(1289,30)).toBe(false);
 });
 it('深夜を全く含まない勤務の手当なし',()=>{
   expect(sum([p('in',540),p('out',1080)])).toMatchObject({nightMin:0,nightEstimated:false});
 });
 it('深夜を挟んで休憩の位置が未確認なら、過少支給を避け上限で仮計算',()=>{
   expect(sum([p('in',1140),p('out',1560)])).toMatchObject({workMin:375,nightMin:240,nightEstimated:true});
 });
 it('実際の深夜休憩位置が分かる旧方式',()=>{
   expect(sum([p('in',1080),p('break_start',1350),p('break_end',1380),p('out',1500)],'2026-12-25')).toMatchObject({workMin:390,nightMin:150,nightEstimated:false});
 });
 it('早朝勤務が全て深夜なら休憩を二重計上しない',()=>{
   expect(sum([p('in',0),p('break_start',60),p('break_end',90),p('out',300)])).toMatchObject({workMin:270,nightMin:270,nightEstimated:false});
 });
 it('新月の給与は時給1200円・実働8時間・深夜4時間＝10800円',()=>{
   const {rows}=buildReportRows({staff,days:[{staffId:1,date:D,punches:split}]});
   expect(rows[0]).toMatchObject({days:1,regularMin:480,nightMin:240});
   expect(nightPremium(rows[0])).toBe(1200);
   expect(reportGross(rows[0])).toBe(10800);
 });
 it('残業と深夜の加算は独立、旧月の自動報告は不変',()=>{
   expect(reportGross({staffId:1,store:'架空',name:'テスト',employment:'パート',days:1,regularMin:480,overtimeMin:60,nightMin:60,hourly:1200,commuteMeans:null,transport:0})).toBe(11400);
   const {rows}=buildReportRows({staff,days:[{staffId:1,date:'2026-12-31',punches:split}]});
   expect(rows[0].nightMin).toBeUndefined();
   expect(reportGross(rows[0])).toBe(9600);
 });
 it('管理者側の旧月の深夜実績にも確認警告を出す',()=>{
   const f=findAnomalies({punches:split.map(x=>({...x,staff_id:1,work_date:'2026-12-31'})),shifts:[],from:'2026-12-01',to:'2026-12-31',today:D});
   expect(f.find(x=>x.code==='late_night')).toMatchObject({level:'warn',text:expect.stringContaining('旧月の報告は自動変更しません')});
 });
 it('時給変更前後で深夜時間を行別集計、円丸めは各行月合計で1回',()=>{
   const wageStaff=[{...staff[0],rates:[{effective_from:D,hourly:1181},{effective_from:'2027-01-03',hourly:1600}]}];
   const one=[p('in',1320),p('out',1321)];
   const {rows}=buildReportRows({staff:wageStaff,days:[{staffId:1,date:D,punches:one},{staffId:1,date:'2027-01-02',punches:one},{staffId:1,date:'2027-01-03',punches:split}]});
   expect(rows).toHaveLength(2);
   expect(rows[0]).toMatchObject({hourly:1181,nightMin:2,days:2});
   expect(nightPremium(rows[0])).toBe(10);
   expect(rows[1]).toMatchObject({hourly:1600,nightMin:240});
   expect(reportGross(rows[1])).toBe(14400);
 });
 it('22時退勤と5時出勤は夜間実働なし',()=>{
   expect(sum([p('in',1080),p('out',1320)]).nightMin).toBe(0);
   expect(sum([p('in',300),p('out',420)]).nightMin).toBe(0);
 });
 it('前日退勤済・翌3時から再出勤は翌日の勤務日とする現行境界を保持',()=>{
   expect(decideWorkDay({date:'2027-01-02',minute:180},D,'out')).toEqual({date:'2027-01-02',minute:180});
   expect(sum([p('in',180),p('out',300)],'2027-01-02').nightMin).toBe(120);
 });
 it('旧実時刻の休憩が深夜境界をまたぐ・分数のみの仮休憩とは区別',()=>{
   const rows=[p('in',1230),p('break_start',1305),p('break_end',1335),p('out',1410)];
   expect(sum(rows,'2026-12-25')).toMatchObject({workMin:150,nightMin:75,nightEstimated:false});
   expect(sum(rows)).toMatchObject({workMin:150,nightMin:90,nightEstimated:true});
 });
 it('自動休憩で全時間が深夜の場合、深夜分が実働を超えない',()=>{
   expect(sum([p('in',1320),p('out',1740)])).toMatchObject({workMin:375,nightMin:375,nightEstimated:false});
 });
});

it('割増の0.5円境界を二重除算の浮動小数誤差で切り捨てない',()=>{
  expect(nightPremium({hourly:900,nightMin:130})).toBe(488);
  // 小数部分が0.5となる整数の組のみ独立に期待値照合。
  for(let hourly=900; hourly<=2500; hourly++) for(let min=1; min<=3000; min++){
    const numerator=hourly*min;
    if(numerator%240===120 && nightPremium({hourly,nightMin:min})!==Math.floor(numerator/240)+1)
      throw new Error('深夜手当の丸めが不一致');
  }
});
