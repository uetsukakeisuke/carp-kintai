import {describe,it,expect} from 'vitest';
import {shiftDeviation, type WorkPunch} from './shift-deviation';
import {summarizeDay,buildReportRows} from './calc';
const D='2026-12-29';
const p=(kind:WorkPunch['kind'],minute:number):WorkPunch=>({kind,minute});
describe('シフト外・超過勤務（実績を落とさない）',()=>{
  const shift={start:540,end:840};
  it('シフトを30分超えたらシフト内5h、外30分、実績5h30',()=>{
    expect(shiftDeviation([p('in',540),p('out',870)],D,shift)).toMatchObject({actualMin:330,insideMin:300,outsideMin:30,reason:'outside',report:'none',uncertain:false});
  });
  it('短い勤務は実績のまま',()=>{
    expect(shiftDeviation([p('in',600),p('out',780)],D,shift)).toMatchObject({actualMin:180,insideMin:180,outsideMin:0,reason:'none'});
  });
  it('早出を打刻した時点で警告',()=>{
    expect(shiftDeviation([p('in',539)],D,shift,539).reason).toBe('outside');
  });
  it('終業時刻にまだ勤務中なら警告',()=>{
    expect(shiftDeviation([p('in',540)],D,shift,840).reason).toBe('outside');
  });
  it('シフトなしへの出勤も記録・警告',()=>{
    expect(shiftDeviation([p('in',540)],D,null,540).reason).toBe('no_shift');
    expect(shiftDeviation([p('in',540),p('out',600)],D,null)).toMatchObject({actualMin:60,insideMin:0,outsideMin:60,reason:'no_shift'});
  });
  it('分割シフトの中抜け勤務も警告',()=>{
    const plan={start:540,end:900,parts:[[540,660],[720,900]] as [number,number][]};
    expect(shiftDeviation([p('in',540),p('out',900)],D,plan)).toMatchObject({insideMin:300,outsideMin:60,reason:'outside'});
    expect(shiftDeviation([p('in',540),p('out',660),p('in',720),p('out',900)],D,plan)).toMatchObject({insideMin:300,outsideMin:0,reason:'none'});
  });
  it('実働8時間ちょうどは報告不要・休憩1分減らすと必須',()=>{
    const plan={start:540,end:1080};
    const work=[p('in',540),p('break_start',720),p('break_end',780),p('out',1080)];
    expect(shiftDeviation(work,D,plan)).toMatchObject({actualMin:480,report:'none'});
    work[2].minute=779;
    expect(shiftDeviation(work,D,plan)).toMatchObject({actualMin:481,report:'required'});
    expect(summarizeDay(work,{date:D,isPast:true}).overtimeMin).toBe(1);
    const {rows}=buildReportRows({staff:[{id:1,name:'TEST',store:'TEST',employment:'TEST',transport:0,commuteMeans:null,rates:[{effective_from:D,hourly:1200}]}],days:[{staffId:1,date:D,punches:work}]});
    expect(rows[0].overtimeMin).toBe(1);
  });
  it('自動休憩は実際の休憩未確認として扱い、超過の可能性を知らせる',()=>{
    expect(shiftDeviation([p('in',540),p('out',1040)],D,{start:540,end:1080})).toMatchObject({actualMin:440,report:'possible',uncertain:true});
  });
  it('仮退勤は実績確定としない',()=>{
    expect(shiftDeviation([p('in',540),{...p('out',1100),via:'auto',original_minute:null}],D,{start:540,end:1080})).toMatchObject({report:'possible',provisional:true,uncertain:true});
  });
  it('深夜をまたぐシフト時間も正しく照合',()=>{
    expect(shiftDeviation([p('in',1320),p('out',1500)],D,{start:1320,end:1440})).toMatchObject({actualMin:180,insideMin:120,outsideMin:60,reason:'outside'});
  });
});
