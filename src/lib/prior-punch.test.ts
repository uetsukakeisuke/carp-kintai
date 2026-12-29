import {describe,it,expect} from 'vitest';
import {priorIssues,issueHref} from './prior-punch';
import type {PunchKind} from './calc';
const p=(work_date:string,kind:PunchKind,minute:number,extra:Record<string,unknown>={})=>({work_date,kind,minute,...extra});
const D='2026-12-05',NEXT='2026-12-06',NOW='2026-12-29';
const original=[p(D,'in',1143),p(NEXT,'in',540),p(NEXT,'out',1020)];
describe('過去の未解決打刻を次回の打刻で確認する',()=>{
 it('12月5日退勤漏れが翌日の打刻以降も消えない',()=>{
  expect(priorIssues(original,[],NOW)).toEqual([{date:D,reason:'missing_out',pending:false}]);
 });
 it('当日と5時前の継続勤務日は未解決履歴に含めない',()=>{
  expect(priorIssues(original,[],D)).toEqual([]);
  expect(priorIssues([...original,p(NOW,'in',540)],[],NOW)).toHaveLength(1);
 });
 it('無関係な申請・誤った退勤時刻ではポップアップを消さない',()=>{
  expect(priorIssues(original,[p(D,'in',1140)],NOW)[0].pending).toBe(false);
  expect(priorIssues(original,[p(D,'out',1140)],NOW)[0].pending).toBe(false);
  expect(priorIssues(original,[p(NEXT,'out',1030)],NOW)[0].pending).toBe(false);
 });
 it('正しい退勤申請は承認待ちに切替、承認後の実績では解決',()=>{
  expect(priorIssues(original,[p(D,'out',1200)],NOW)[0].pending).toBe(true);
  expect(priorIssues([...original,p(D,'out',1200)],[],NOW)).toEqual([]);
 });
 it('休憩終了と退勤両方の漏れを検出、片方のみでは未解決',()=>{
  const ps=[p(D,'in',540),p(D,'break_start',720)];
  expect(priorIssues(ps,[],NOW)[0].reason).toBe('open_break');
  expect(priorIssues(ps,[p(D,'break_end',750)],NOW)[0].pending).toBe(false);
  expect(priorIssues(ps,[p(D,'out',900)],NOW)[0].pending).toBe(false);
  expect(priorIssues(ps,[p(D,'break_end',750),p(D,'out',900)],NOW)[0].pending).toBe(true);
 });
 it('退勤済みでも休憩開始だけが残っている日は確認を促す',()=>{
  const ps=[p(D,'in',540),p(D,'break_start',720),p(D,'out',900)];
  expect(priorIssues(ps,[],NOW)[0].reason).toBe('open_break');
  expect(priorIssues(ps,[p(D,'break_end',750)],NOW)[0].pending).toBe(true);
 });
 it('仮退勤は本人実績の承認待ちまで未解決',()=>{
  const d='2026-12-28';
  const ps=[p(d,'in',540),p(d,'out',1080,{via:'auto',original_minute:null})];
  expect(priorIssues(ps,[],NOW)[0].reason).toBe('provisional');
  expect(priorIssues(ps,[p(d,'out',1080)],NOW)[0].pending).toBe(true);
  expect(priorIssues([ps[0],{...ps[1],original_minute:1080}],[],NOW)).toEqual([]);
 });
 it('出勤漏れ（退勤だけ）と個人カレンダーの正しい月リンク',()=>{
  expect(priorIssues([p(D,'out',1020)],[],NOW)).toEqual([{date:D,reason:'missing_in',pending:false}]);
  expect(priorIssues([p(D,'out',1020)],[p(D,'in',540)],NOW)[0].pending).toBe(true);
  expect(issueHref(D)).toBe('/me/calendar?ym=2026-12&d=2026-12-05');
 });
 it('分割勤務では最初の退勤修正で最後の未打刻を隠さない',()=>{
  const ps=[p(D,'in',540),p(D,'out',660),p(D,'in',720)];
  expect(priorIssues(ps,[p(D,'out',900)],NOW)[0].pending).toBe(false);
 });
});
