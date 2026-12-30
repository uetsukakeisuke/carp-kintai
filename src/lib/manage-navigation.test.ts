import {describe,it,expect} from 'vitest';
import {managementNavigation} from './manage-navigation';
describe('shared management menu',()=>{
 it('uses the same 5 groups, order and destination with either elevated role',()=>{
  for(const admin of [true,false]) expect(managementNavigation(admin).map(g=>[g.label,g.href])).toEqual([
   ['シフト','/manage/shifts'],['予定表','/manage/tasks'],['勤怠','/manage/attendance'],['給与・経費','/manage/report'],['管理','/manage/staff']
  ]);
 });
 it('does not remove or duplicate any business route; the old URL remains compatible',()=>{
  const nav=managementNavigation(true), pages=nav.flatMap(g=>g.pages.map(p=>p.href));
  expect(new Set(pages).size).toBe(pages.length);
  expect(pages.sort()).toEqual(['/manage/api','/manage/attendance','/manage/expenses','/manage/forecast','/manage/hopes','/manage/my-expenses','/manage/notify','/manage/payslips','/manage/report','/manage/settings','/manage/shifts','/manage/slots','/manage/staff','/manage/staff-expenses','/manage/tasks'].sort());
  expect(nav.find(g=>g.label==='管理')?.also).toContain('/manage/more');
  expect(pages).not.toContain('/manage/orders');
 });
 it('keeps administrator-only links out of manager navigation and active-route matching',()=>{
  const nav=managementNavigation(false);
  for(const path of ['/manage/api','/manage/expenses','/manage/my-expenses','/manage/notify','/manage/orders','/manage/staff-expenses']){
   expect(nav.flatMap(g=>g.pages).some(p=>p.href===path)).toBe(false);
   expect(nav.flatMap(g=>g.also??[])).not.toContain(path);
  }
 });
 it('makes personal receipt entry directly visible from payroll group',()=>{
  const group=managementNavigation(true).find(g=>g.label==='給与・経費');
  expect(group?.pages[1]).toMatchObject({href:'/manage/my-expenses',label:'自分の領収書申請'});
  expect(group?.also).toContain('/manage/my-expenses');
 });
});
