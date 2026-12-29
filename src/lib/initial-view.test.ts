import {describe,it,expect} from 'vitest';
import {attendanceHistoryStart,showingDetails} from './initial-view';
describe('initial attendance views',()=>{
 it('daily view reads 14 days by default, only explicit review asks for past 60 more',()=>{
  expect(attendanceHistoryStart('2026-12-16')).toBe('2026-12-16');
  expect(attendanceHistoryStart('2026-12-16','1')).toBe('2026-10-17');
 });
 it('monthly default keeps the full month and historical review separately',()=>{
  expect(attendanceHistoryStart('2026-12-01')).toBe('2026-12-01');
  expect(attendanceHistoryStart('2026-12-01','1')).toBe('2026-10-02');
 });
 it('never accidentally enables optional queries from other parameters',()=>{
  expect(showingDetails(undefined)).toBe(false);expect(showingDetails('true')).toBe(false);expect(showingDetails('0')).toBe(false);expect(showingDetails('1')).toBe(true);
 });
});
