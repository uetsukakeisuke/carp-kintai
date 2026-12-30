import { describe,it,expect } from 'vitest';
import { describePunchFace, faceEventText, needsFaceReview, faceReviewEntries } from './punch-face-detail';
import { findAnomalies } from './anomaly';
const base={kind:'in' as const,minute:540,via:'mobile',staff_id:1,work_date:'2026-12-20',id:1};
describe('管理者の打刻ごとの顔照合表示',()=>{
 it.each([['ok','照合一致',false],['mismatch','照合不一致',true],['skipped','照合未実施',true],['registered','端末で初回登録',false],['reregistered','端末で再登録',true],['file','画像ファイルで確認',true],[null,'照合結果の記録なし',false]] as const)('結果 %s を正しく区別し写真の閲覧を約束しない',(face,label,needsReview)=>{
  expect(describePunchFace({...base,face})).toMatchObject({label,needsReview,event:'出勤',time:'9:00',route:'個人画面'});
  expect(describePunchFace({...base,face}).photo).toContain('保存していません');
 });
 it('スキップ時は撮影していないと断定せず、記録なしを説明',()=>expect(describePunchFace({...base,face:'skipped'}).reason).toContain('撮影を試したか'));
 it.each(['admin','auto','correction'])('非端末経路 %s の結果なしは対象外',via=>expect(describePunchFace({...base,via,face:null})).toMatchObject({label:'顔照合対象外',needsReview:false}));
 it('未知の結果を成功や不一致と推測しない',()=>expect(describePunchFace({...base,face:'new-unknown',via:'unknown'})).toMatchObject({label:'照合結果の記録なし',route:'打刻経路の記録なし'}));
 it('四種類の打刻と時間を明示（翌日25時も保持）',()=>{
  expect(faceEventText({...base,kind:'out',minute:1500,face:'mismatch'})).toBe('退勤 25:00（照合不一致）');
  expect(faceEventText({...base,kind:'break_start',minute:720,face:'skipped'})).toBe('休憩開始 12:00（照合未実施）');
  expect(faceEventText({...base,kind:'break_end',minute:780,face:'reregistered'})).toBe('休憩終了 13:00（端末で再登録）');
 });
 it('同じ人・日・同姓同名でも打刻単位、非対象スタッフは含めない',()=>{
  const rows=[{...base,face:'skipped'},{...base,id:2,kind:'out' as const,minute:1020,face:'mismatch'},{...base,id:3,staff_id:2,face:'reregistered'},{...base,id:4,staff_id:3,face:'skipped'},{...base,id:5,face:'ok'}];
  expect(faceReviewEntries(rows,[{id:1,name:'架空同名'},{id:2,name:'架空同名'}]).map(p=>p.id).sort()).toEqual([1,2,3]);
 });
 it('打刻日時別の顔要確認を月間自動チェックにも出す',()=>{
  const punches=[{...base,face:'skipped'},{...base,kind:'out' as const,minute:1020,face:'reregistered'}];
  const found=findAnomalies({punches,shifts:[],from:base.work_date,to:base.work_date,today:'2026-12-29'}).find(f=>f.code==='face');
  expect(found?.text).toBe('出勤 9:00（照合未実施）・退勤 17:00（端末で再登録）');
 });
 it('要確認と未記録は混同しない',()=>expect([needsFaceReview(null),needsFaceReview('ok'),needsFaceReview('skipped')]).toEqual([false,false,true]));
});
