import {describe,it,expect,vi,beforeEach} from 'vitest';
const mock=vi.hoisted(()=>({user:null as null|{role:string},reads:0}));
vi.mock('@/lib/auth',()=>({currentUser:async()=>mock.user,isManager:(u:{role:string})=>['admin','manager'].includes(u.role)}));
vi.mock('@/lib/data',()=>({listStaff:async()=>{mock.reads++;return [{id:1,name:'A',active:true,store_id:2,pin:'not returned',salary:123}]},punchesBetween:async()=>{mock.reads++;return []},publishedShifts:async()=>{mock.reads++;return []}}));
import {NextRequest} from 'next/server';
import {GET} from '../app/api/manage/attendance-now/route';
const req=(store='2')=>new NextRequest('https://example.invalid/api/manage/attendance-now?store='+store);
beforeEach(()=>{mock.user=null;mock.reads=0;});
describe('現在状態APIの認可と最小情報',()=>{
 it('未ログイン403、データ読取りなし',async()=>{expect((await GET(req())).status).toBe(403);expect(mock.reads).toBe(0);});
 it('スタッフ403、データ読取りなし',async()=>{mock.user={role:'staff'};expect((await GET(req())).status).toBe(403);expect(mock.reads).toBe(0);});
 it('不正な店舗番号400',async()=>{mock.user={role:'admin'};expect((await GET(req('x'))).status).toBe(400);expect(mock.reads).toBe(0);});
 it('管理者3回の読取り、no-store、給与・PINなし',async()=>{mock.user={role:'manager'};const r=await GET(req());expect(r.status).toBe(200);expect(mock.reads).toBe(3);expect(r.headers.get('cache-control')).toBe('no-store');expect((await r.json()).rows).toEqual([{id:1,name:'A',state:'none',detail:'本日の勤務予定・打刻なし'}]);});
});
