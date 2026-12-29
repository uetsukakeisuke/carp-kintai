import { describe, expect, it } from 'vitest';
import { buildAttendanceBudget, type BudgetSource, type BudgetPunch } from './attendance-budget';
const store={id:5,budget_weekday:10000,budget_friday:15000,budget_weekend:20000};
const now={date:'2026-12-29',minute:720}, month='2026-12';
const staff=[
  {id:1,active:true,store_id:5,pay_type:'hourly' as const},
  {id:2,active:false,store_id:5,pay_type:'hourly' as const},
  {id:3,active:true,store_id:6,pay_type:'hourly' as const},
  {id:4,active:true,store_id:5,pay_type:'monthly' as const},
  {id:5,active:true,store_id:5,pay_type:'hourly' as const},
];
const rate = (id:number,hourly:number,effective_from='2026-01-01')=>({staff_id:id,hourly,effective_from});
const rates=[rate(1,1200),rate(1,1500,'2026-12-15'),rate(2,1000),rate(3,1300),rate(4,1000)];
const punches=(id:number,date:string,events:[BudgetPunch['kind'],number][],s:number|null=5):BudgetPunch[]=>events.map(([kind,minute])=>({staff_id:id,work_date:date,store_id:s,kind,minute}));
const shift = (id:number,date:string,start_min=540,end_min=1020,parts?:[number,number][])=>({staff_id:id,work_date:date,start_min,end_min,parts});
const fixture=(overrides:Partial<BudgetSource>={}):BudgetSource=>({staff,punches:[],shifts:[],rates,overrides:[],...overrides});
const get=(x:Partial<BudgetSource>,t=now,m=month)=>buildAttendanceBudget(m,store,fixture(x),t);
describe('attendance monthly budget | read-only comparable costs',()=>{
  it('exactly matches hourly shift plan formula with explicit and auto breaks',()=>{
    const r=get({shifts:[shift(1,'2026-12-01'),shift(1,'2026-12-20',540,1020,[[540,720],[780,1020]])]});
    expect(r.monthPlan).toBe(8700+10500);expect(r.planThrough).toBe(r.monthPlan);
  });
  it('uses old and new wages on effective dates',()=>{
    const r=get({punches:[...punches(1,'2026-12-14',[['in',540],['out',600]]),...punches(1,'2026-12-15',[['in',540],['out',600]])]});
    expect(r.actual).toBe(2700);
  });
  it('uses actual breaks before switch and auto breaks after switch',()=>{
    const r=get({punches:[...punches(1,'2026-12-20',[['in',540],['break_start',720],['break_end',780],['out',1020]]),...punches(1,'2026-12-26',[['in',540],['out',1020]])]});
    expect(r.actual).toBe(10500+10875);
  });
  it('honors explicit break correction after switch',()=>{
    const r=get({punches:punches(1,'2026-12-26',[['in',540],['break_start',720],['break_end',780],['out',1020]])});
    expect(r.actual).toBe(10500);
  });
  it('current live punches use now time and label live',()=>{
    const r=get({punches:punches(1,now.date,[['in',540]])});
    expect(r.actual).toBe(4500);expect(r.live).toBe(1);
  });
  it('past incomplete excludes all cost even when part of day closed',()=>{
    const r=get({punches:punches(1,'2026-12-28',[['in',540],['out',600],['in',660]])});
    expect(r.actual).toBe(0);expect(r.incomplete).toBe(1);
  });
  it('out without an in is incomplete, not a confirmed zero',()=>{
    const r=get({punches:punches(1,'2026-12-28',[['out',600]])});
    expect(r.actual).toBe(0);expect(r.incomplete).toBe(1);
  });
  it('missing rate is explicit for actuals and plans',()=>{
    const r=get({shifts:[shift(5,'2026-12-28')],punches:punches(5,'2026-12-28',[['in',540],['out',600]])});
    expect(r.actual).toBe(0);expect(r.monthPlan).toBe(0);
    expect(r.missingRate).toBe(1);expect(r.planMissingRate).toBe(1);
  });
  it('actual includes retired and visitors, plan matches active home, monthly pay excluded',()=>{
    const r=get({shifts:staff.map(s=>shift(s.id,'2026-12-28',540,600)),punches:staff.slice(0,4).flatMap(s=>punches(s.id,'2026-12-28',[['in',540],['out',600]]))});
    expect(r.actual).toBe(1500+1000+1300);expect(r.monthPlan).toBe(1500);
  });
  it('store is selected using punch store override and null falls back to home',()=>{
    const r=get({punches:[...punches(1,'2026-12-27',[['in',540],['out',600]],null), ...punches(3,'2026-12-27',[['in',540],['out',600]],null),...punches(1,'2026-12-28',[['in',540],['out',600]],6)]});
    expect(r.actual).toBe(1500);
  });
  it('uses store weekday/Friday/weekend budget and daily zero override',()=>{
    // Dec 2026: 19 Mon-Thu, 4 Friday, 8 weekend
    const r=get({overrides:[{work_date:'2026-12-04',amount:0},{work_date:'2026-12-05',amount:5000}]});
    expect(r.budget).toBe(190000+60000+160000-15000-15000);
  });
  it('distinguishes month plan and same-days plan; never includes future punches',()=>{
    const r=get({shifts:[shift(1,'2026-12-28',540,600),shift(1,'2026-12-30',540,600)],punches:punches(1,'2026-12-30',[['in',540],['out',600]])});
    expect(r.planThrough).toBe(1500);expect(r.monthPlan).toBe(3000);expect(r.actual).toBe(0);expect(r.days[29].elapsed).toBe(false);
  });
  it('future month has no elapsed date; historical month has all dates',()=>{
    expect(get({},now,'2027-01').actualThrough).toBe(null);
    expect(get({},now,'2026-11').actualThrough).toBe('2026-11-30');
  });
  it('counts overnight still-open yesterday at early-morning time',()=>{
    const r=get({punches:punches(1,'2026-12-28',[['in',1380]])},{date:'2026-12-29',minute:60});
    expect(r.actual).toBe(3000);expect(r.live).toBe(1);
  });
  it('does not assume yesterday open when same person has a today punch',()=>{
    const r=get({punches:[...punches(1,'2026-12-28',[['in',1380]]),...punches(1,'2026-12-29',[['in',30]])]},{date:'2026-12-29',minute:60});
    expect(r.actual).toBe(750);expect(r.incomplete).toBe(1);
  });
  it('counts overnight on last prior-month day without including future month',()=>{
    const r=get({punches:punches(1,'2026-12-31',[['in',1380]])},{date:'2027-01-01',minute:60});
    expect(r.actual).toBe(3000);expect(r.actualThrough).toBe('2026-12-31');
  });
  it('compares 8,000 yen budget / 6,000 yen edit plan / 7,200 actual; separate public plan',()=>{
    const r=get({overrides:[{work_date:'2026-12-01',amount:8000}],shifts:[shift(1,'2026-12-01',540,840)],published:[shift(1,'2026-12-01',540,780)],punches:punches(1,'2026-12-01',[['in',540],['out',900]])},{date:'2026-12-01',minute:1000});
    expect(r.budgetThrough).toBe(8000);expect(r.planThrough).toBe(6000);expect(r.actual).toBe(7200);expect(r.publishedThrough).toBe(4800);
    expect(r.actual-r.budgetThrough).toBe(-800);expect(r.actual-r.planThrough).toBe(1200);expect(r.actual-r.publishedThrough).toBe(2400);
  });
});
