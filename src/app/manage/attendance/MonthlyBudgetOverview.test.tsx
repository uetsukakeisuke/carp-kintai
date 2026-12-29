import { renderToStaticMarkup } from 'react-dom/server';
import { describe,expect,it,vi } from 'vitest';
vi.mock('@/components/IntentLink',()=>({default:(p:{href:string;children:React.ReactNode;className?:string})=><a href={p.href} className={p.className}>{p.children}</a>}));
vi.mock('@/lib/time',async()=>await import('../../../lib/time'));
vi.mock('@/lib/attendance-budget-data',()=>({attendanceBudget:vi.fn()}));
import {BudgetView} from './MonthlyBudgetOverview';
import type {AttendanceBudget} from '../../../lib/attendance-budget';
const now={date:'2026-12-29',minute:720};
const sample:AttendanceBudget={month:'2026-12',actualThrough:'2026-12-29',monthPlan:21750,planThrough:10875,publishedMonth:9000,publishedThrough:9000,budgetThrough:375000,actual:12000,budget:395000,incomplete:1,missingRate:2,planMissingRate:3,publishedMissingRate:4,live:1,days:[{date:'2026-12-03',budget:10000,actual:12000,plan:10875,published:9000,elapsed:true,incomplete:0,missingRate:0,planMissingRate:0,publishedMissingRate:0,live:0},{date:'2026-12-30',budget:10000,actual:0,plan:10875,published:0,elapsed:false,incomplete:0,missingRate:0,planMissingRate:0,publishedMissingRate:0,live:0}]};
describe('monthly budget summary markup',()=>{
 it('renders actual, month plan, current plan, budget utilization and date links',()=>{
   const html=renderToStaticMarkup(<BudgetView data={sample} storeId={8001} now={now}/>);
   for(const value of ['¥12,000','¥21,750','¥10,875','¥395,000','3.0%','予算残 ¥383,000','+¥1,125','本日分も終日含む','¥9,000','¥375,000','−¥363,000','/manage/shifts?store=8001&amp;ym=2026-12','/manage/attendance?store=8001&amp;d=2026-12-03','日別の人件費・予算をみる']) expect(html).toContain(value);
 });
 it('marks every missing amount and distinguishes estimate from payroll',()=>{
  const html=renderToStaticMarkup(<BudgetView data={sample} storeId={8001} now={now}/>);
  for(const value of ['出退勤の不足 1人日','実績の時給未設定 2人日','編集シフトの時給未設定 3人日','公開済シフトの時給未設定 4人日','勤務中 1人日','正式な給与・会計実績とは別','月給・残業／深夜割増']) expect(html).toContain(value);
 });
 it('zero budget and future dates are not shown as zero-percent or misleading comparisons',()=>{
  const html=renderToStaticMarkup(<BudgetView data={{...sample,month:'2027-01',actualThrough:null,budget:0,actual:0,live:0,incomplete:0,missingRate:0,planMissingRate:0,publishedMissingRate:0}} storeId={8001} now={now}/>);
  expect(html).toContain('未設定');expect(html).toContain('まだ集計対象日なし');expect(html).not.toContain('同じ日までの予算累計');expect(html).not.toContain('0.0%');
 });
});
