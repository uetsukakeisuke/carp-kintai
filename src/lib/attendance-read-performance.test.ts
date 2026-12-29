import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PunchRow, StaffRow, ShiftCell } from './data';
const mock = vi.hoisted(() => ({ queries: [] as string[], rows: {} as Record<string, unknown[]> }));
vi.mock('server-only', () => ({}));
vi.mock('./db', () => ({
  sql: async (parts: TemplateStringsArray, ...args: unknown[]) => {
    const q = parts.join('?').toLowerCase();
    const table = /from\s+(\w+)/.exec(q)?.[1] ?? '';
    mock.queries.push(table);
    let rows = mock.rows[table] ?? [];
    if (table === 'punches' || table === 'published_shifts') {
      rows = rows.filter((r: any) => r.work_date >= String(args[0]) && r.work_date <= String(args[1]));
      if (table === 'published_shifts' && args[2] != null) rows = rows.filter((r: any) => r.store_id === args[2]);
    }
    if (table === 'staff' && q.includes('where active order')) rows = rows.filter((r: any) => r.active).sort((a:any,b:any)=>a.sort-b.sort||a.id-b.id);
    return rows;
  }, audit: vi.fn(),
}));
vi.mock('./time', async original => ({ ...await original<typeof import('./time')>(), jstParts: () => ({ date: '2026-12-29', minute: 900 }) }));
import { monthBundle, whoIsWorking } from './data';
import { anomaliesFor, anomaliesFromReads } from './anomaly-data';
const mkStaff=(id:number,store_id:number,active=true,sort=0):StaffRow=>({id,name:'架空スタッフ'+id,kana:null,role:'staff',employment:'アルバイト',pay_type:'hourly',store_id,transport_per_day:0,commute_means:null,active,sort,pin_must_change:false,locked_until:null});
const staff=[mkStaff(2,1),mkStaff(1,1),mkStaff(3,2),mkStaff(4,1,false)];
const punch=(id:number,staff_id:number,store_id:number|null,work_date:string,kind:PunchRow['kind'],minute:number,face:PunchRow['face']=null):PunchRow=>({id,staff_id,store_id,work_date,kind,minute,face,via:'terminal',original_minute:null,correction_reason:null});
const punches=[punch(1,1,null,'2026-12-27','in',540,'mismatch'),punch(2,3,2,'2026-12-27','in',540),punch(3,2,1,'2026-12-28','in',540),punch(4,2,1,'2026-12-28','out',1020),punch(5,1,1,'2026-12-29','in',540),punch(6,3,2,'2026-12-29','in',540)];
const shifts:(ShiftCell&{store_id:number})[]=[{staff_id:1,work_date:'2026-12-29',store_id:1,start_min:540,end_min:1020,parts:null},{staff_id:3,work_date:'2026-12-29',store_id:2,start_min:540,end_min:1020,parts:null}];
function fixture(){
 mock.queries.length=0;
 mock.rows={staff,punches,published_shifts:shifts,shift_periods:[{id:1,status:'draft'}],shifts:shifts.slice(0,1),shift_hopes:[],hope_submissions:[],daily_budgets:[],wage_rates:[],min_wages:[]};
}
afterEach(()=>mock.queries.length=0);
describe('既存の読取結果、異常チェック・顔・勤務状態を維持しSQLのみ削減',()=>{
 it('自動チェックの事前読取再利用でDB問合せ3→0、別店舗とnull所属打刻の扱い同じ',async()=>{
   fixture();
   const before=await anomaliesFor(1,'2026-12-27','2026-12-29');
   expect(mock.queries).toHaveLength(3);
   mock.queries.length=0;
   const after=anomaliesFromReads(1,'2026-12-27','2026-12-29',staff,punches,shifts.filter(x=>x.store_id===1),'2026-12-29');
   expect(after).toEqual(before);
   expect(after.some(x=>x.staffId===1&&x.code==='face')).toBe(true);
   expect(after.every(x=>x.staffId!==3)).toBe(true);
   expect(mock.queries).toHaveLength(0);
 });
 it('現在勤務ボードは既存結果と同一（全店・退職者除外・同時刻順）、3→1問合せ',async()=>{
   fixture();
   const before=await whoIsWorking();
   expect(mock.queries).toHaveLength(3);
   mock.queries.length=0;
   const after=await whoIsWorking(null,{staff,punches,now:{date:'2026-12-29',minute:900}});
   expect(after).toEqual(before);
   expect(after.working.map(x=>x.id)).toEqual([1,3]);
   expect(mock.queries).toEqual(['published_shifts']);
 });
 it('シフト月データは公開済み未使用行を取りに行かず、希望画面は人件費データも取得しない',async()=>{
   fixture();
   const b=await monthBundle(1,2026,12,'shifts');
   expect(b.drafts).toEqual(shifts.slice(0,1));
   expect(mock.queries).toHaveLength(8);
   expect(mock.queries).not.toContain('published_shifts');
   mock.queries.length=0;
   const h=await monthBundle(1,2026,12,'hopes');
   expect(h.staff).toEqual(b.staff);
   expect(h.hopes).toEqual(b.hopes);
   expect(h.subs).toEqual(b.subs);
   expect(h.period).toEqual(b.period);
   expect(mock.queries.sort()).toEqual(['hope_submissions','shift_hopes','shift_periods','staff']);
 });
});
