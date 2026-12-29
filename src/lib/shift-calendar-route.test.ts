import {describe,it,expect,vi,beforeEach} from 'vitest';
const mock=vi.hoisted(()=>({user:null as null|{role:string},status:'published',store:true,queries:[] as string[]}));
vi.mock('@/lib/auth',()=>({currentUser:async()=>mock.user,isManager:(u:{role:string})=>['admin','manager'].includes(u.role)}));
vi.mock('@/lib/data',()=>({readParts:(p:unknown)=>p??null}));
vi.mock('@/lib/db',()=>({sql:{begin:async(fn:(tx:any)=>Promise<any>)=>fn(async(s:TemplateStringsArray)=>{
 const q=s.join('?').toLowerCase();mock.queries.push(q);
 if(q.includes('from stores'))return mock.store?[{name:'架空店舗'}]:[];
 if(q.includes('from shift_periods'))return [{status:mock.status}];
 if(q.includes('from published_shifts'))return [{staff_id:1,name:'架空社員',work_date:'2027-01-01',start_min:540,end_min:720,parts:null}];
 if(q.includes('from shift_slots'))return [];
 if(q.includes('from day_tasks'))return [{work_date:'2027-01-01',title:'全体指示',at_min:null}];
 return [];
})}}));
import {NextRequest} from 'next/server';
import {GET} from '../app/api/manage/shift-pdf/route';
const req=(store='2',ym='2027-01')=>new NextRequest('https://example.invalid/api/manage/shift-pdf?store='+store+'&ym='+ym);
beforeEach(()=>{mock.user=null;mock.status='published';mock.store=true;mock.queries.length=0;});
describe('月間PDF API',()=>{
 it('未ログイン・一般スタッフ権限では読取なし',async()=>{expect((await GET(req())).status).toBe(403);mock.user={role:'staff'};expect((await GET(req())).status).toBe(403);expect(mock.queries).toHaveLength(0);});
 it('不正年月・店舗を拒否',async()=>{mock.user={role:'admin'};expect((await GET(req('2','2027-13'))).status).toBe(400);expect((await GET(req('x'))).status).toBe(400);expect(mock.queries).toHaveLength(0);});
 it('非公開月は409・確定シフト読取なし',async()=>{mock.user={role:'manager'};mock.status='draft';expect((await GET(req())).status).toBe(409);expect(mock.queries.some(q=>q.includes('published_shifts'))).toBe(false);});
 it('存在しない店舗は404',async()=>{mock.user={role:'admin'};mock.store=false;expect((await GET(req())).status).toBe(404);});
 it('管理者が確定公開版を実PDFとしてダウンロード、個人情報は照会しない',async()=>{
  mock.user={role:'manager'};mock.status='changed';
  const r=await GET(req());expect(r.status).toBe(200);
  expect(r.headers.get('content-type')).toBe('application/pdf');
  expect(r.headers.get('content-disposition')).toContain('attachment; filename=shift-2027-01.pdf');
  expect(r.headers.get('cache-control')).toContain('no-store');
  const b=new Uint8Array(await r.arrayBuffer());expect(Buffer.from(b.subarray(0,5)).toString()).toBe('%PDF-');
  expect(mock.queries.some(q=>q.includes('repeatable read read only'))).toBe(true);
  expect(mock.queries.some(q=>q.includes('from shifts ')||q.includes('shift_hopes')||q.includes('wage_rates'))).toBe(false);
  const task=mock.queries.find(q=>q.includes('from day_tasks'))!;
  expect(task).toContain('staff_id is null');expect(task).toContain("kind='task'");expect(task).not.toContain('note');
 },30000);
});
