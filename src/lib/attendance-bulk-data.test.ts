import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import type {AttendanceInput} from './attendance-bulk';
const mock=vi.hoisted(()=>({db:null as any}));
vi.mock('server-only',()=>({}));
vi.mock('./db',()=>({sql:Object.assign(async(parts:TemplateStringsArray,...args:unknown[])=>(await mock.db.query(parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,''),args)).rows,{
 begin:async(f:any)=>{await mock.db.exec('begin');try{const r=await f(Object.assign(async(parts:TemplateStringsArray,...args:unknown[])=>(await mock.db.query(parts.reduce((s,p,i)=>s+(i?'$'+i:'')+p,''),args)).rows,{json:(x:unknown)=>JSON.stringify(x)}));await mock.db.exec('commit');return r;}catch(e){await mock.db.exec('rollback');throw e;}},
}),audit:vi.fn()}));
vi.mock('./time',async(importOriginal)=>({...await importOriginal<typeof import('./time')>(),jstParts:()=>({date:'2026-12-29',minute:900})}));
import {addAttendanceBulk} from './data';
import {validateAttendanceBulk} from './attendance-bulk';
const db=new PGlite(),now={date:'2026-12-29',minute:900};
const input:AttendanceInput={start:540,end:1020,breakMode:'actual',breakStart:720,breakEnd:780,reason:'架空テスト',confirmed:true};
const item=(staffId:number,day:number)=>({staffId,date:'2026-12-'+String(day).padStart(2,'0')});
const submit=(ts:ReturnType<typeof item>[])=>addAttendanceBulk(3,validateAttendanceBulk(1,ts,input,now)!);
const n=async(day:number)=>Number((await db.query<{n:number}>(`select count(*)::int n from punches where work_date='2026-12-${String(day).padStart(2,'0')}'`)).rows[0].n);
beforeAll(async()=>{mock.db=db;await db.exec(`
 create table stores(id int primary key,active bool);insert into stores values(1,true),(2,true);
 create table staff(id int primary key,store_id int,active bool);insert into staff values(1,1,true),(2,1,true),(3,1,true),(4,2,true),(5,1,false);
 create table punches(id serial primary key,staff_id int,store_id int,work_date date,kind text,minute int,via text,correction_reason text,voided bool default false);
 create table correction_requests(staff_id int,work_date date,status text);
 create table payslips(id serial primary key,work_year int,work_month int);
 create table audit_log(actor_id int,action text,detail jsonb);
 insert into punches(staff_id,store_id,work_date,kind,minute,voided) values(1,2,'2026-12-10','in',540,false),(2,1,'2026-12-11','out',1020,true);
 insert into correction_requests values(1,'2026-12-12','pending'),(1,'2026-12-13','rejected');
 `);});
afterAll(async()=>db.close());
describe('一括実績登録 SQL/原子性（架空DB）',()=>{
 it('複数人・複数日に4打刻をまとめて保存し監査を同時記録',async()=>{
  expect((await submit([item(2,2),item(1,1)])).ok).toBe(true);expect(await n(1)).toBe(4);expect(await n(2)).toBe(4);
  expect((await db.query("select action from audit_log")).rows).toEqual([{action:'attendance_bulk_add'}]);
 });
 it('別店舗の打刻がある日を含むと全件拒否',async()=>{expect((await submit([item(1,3),item(1,10)])).ok).toBe(false);expect(await n(3)).toBe(0);});
 it('取消された打刻も保護し全件拒否',async()=>{expect((await submit([item(1,4),item(2,11)])).ok).toBe(false);expect(await n(4)).toBe(0);});
 it('未承認・却下履歴を勝手に承認せず全件拒否',async()=>{for(const day of [12,13])expect((await submit([item(1,5),item(1,day)])).ok).toBe(false);expect(await n(5)).toBe(0);expect((await db.query("select status from correction_requests order by work_date")).rows).toEqual([{status:'pending'},{status:'rejected'}]);});
 it('別所属・退職者を拒否',async()=>{for(const id of [4,5])expect((await submit([item(1,6),item(id,6)])).ok).toBe(false);expect(await n(6)).toBe(0);});
 it('二重登録を拒否',async()=>{expect((await submit([item(1,1),item(2,7)])).ok).toBe(false);expect(await n(1)).toBe(4);expect(await n(7)).toBe(0);});
 it('給与明細登録済み月を拒否',async()=>{await db.exec("insert into payslips(work_year,work_month)values(2026,12)");expect((await submit([item(1,8),item(2,8)])).ok).toBe(false);expect(await n(8)).toBe(0);});
});
