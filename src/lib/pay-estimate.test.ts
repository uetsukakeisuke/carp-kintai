import {describe,it,expect} from 'vitest';
import {estimateMonth,type EstimateDay} from './pay-estimate';
import type {PunchKind,WageRate} from './calc';
const p=(date:string,...ps:[PunchKind,number][]):EstimateDay=>({date,punches:ps.map(([kind,minute])=>({kind,minute}))});
const rate:WageRate[]=[{effective_from:'2026-12-01',hourly:1200}];
const estimate=(days:EstimateDay[],rates=rate,active={date:'2026-12-28',minute:900})=>estimateMonth('2026-12',days,rates,active);
describe('current month wage estimate',()=>{
 it('completed minutes',()=>expect(estimate([p('2026-12-20',['in',540],['out',675])])).toMatchObject({minutes:135,amount:2700,days:1}));
 it('pay rate changes by work date',()=>expect(estimate([p('2026-12-10',['in',540],['out',600]),p('2026-12-28',['in',540],['out',600])],[...rate,{effective_from:'2026-12-27',hourly:1500}])).toMatchObject({amount:2700,days:2,minutes:120}));
 it('manual breaks before auto rule',()=>expect(estimate([p('2026-12-24',['in',540],['break_start',720],['break_end',750],['out',900])]).minutes).toBe(330));
 it('auto break over six hours',()=>expect(estimate([p('2026-12-27',['in',540],['out',901])]).minutes).toBe(316));
 it('active minute changes at break boundary',()=>{const d=[p('2026-12-28',['in',540])];expect(estimate(d,rate,{date:'2026-12-28',minute:900}).amount).toBe(7200);expect(estimate(d,rate,{date:'2026-12-28',minute:901})).toMatchObject({amount:6320,live:{minutes:316,amount:6320}})});
 it('multiple completed segments',()=>expect(estimate([p('2026-12-28',['in',540],['out',600],['in',660],['out',720])]).amount).toBe(2400));
 it('past missing checkout excluded',()=>expect(estimate([p('2026-12-27',['in',540]),p('2026-12-28',['in',540],['out',600])])).toMatchObject({amount:1200,missingDates:['2026-12-27']}));
 it('month boundary, overnight attributed to work date',()=>expect(estimate([p('2026-11-30',['in',1380],['out',1500]),p('2026-12-01',['in',1380],['out',1500]),p('2026-12-29',['in',540],['out',600])])).toMatchObject({minutes:120,amount:2400,days:1}));
 it('missing hourly rate is surfaced',()=>expect(estimate([p('2026-12-27',['in',540],['out',600])],[])).toMatchObject({amount:0,minutes:60,hasRate:false,missingRateDates:['2026-12-27']}));
 it('overtime basic pay only',()=>expect(estimate([p('2026-12-27',['in',540],['out',1140])])).toMatchObject({minutes:540,amount:10800}));
 it('rounds per rate total rather than daily',()=>expect(estimate([p('2026-12-20',['in',540],['out',541]),p('2026-12-21',['in',540],['out',541])],[{effective_from:'2026-12-01',hourly:1100}]).amount).toBe(37));
});
