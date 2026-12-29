import {describe,it,expect,vi} from 'vitest';
const auth=vi.hoisted(()=>({role:'admin'}));
vi.mock('@/lib/auth',()=>({currentUser:async()=>({id:1,role:auth.role}),isManager:()=>true}));
vi.mock('@/lib/db',()=>({audit:vi.fn()}));
const mock=vi.hoisted(()=>({reportBundle:vi.fn(),build:vi.fn()}));
vi.mock('@/lib/report',()=>({reportBundle:mock.reportBundle,buildReportXlsx:mock.build}));
vi.mock('@/lib/xlsx',()=>({xlsxResponse:()=>new Response('xlsx')}));
import {GET} from './route';
describe('expense report export guard',()=>{
 const request=()=>new Request('https://example.test/api/report?ym=2026-12');
 it('does not build or return Excel when a late company-paid claim conflicts',async()=>{
  mock.reportBundle.mockRejectedValueOnce(new Error('後着の会社払い・承認済み申請に重複候補があります。'));
  const r=await GET(request());
  expect(r.status).toBe(409);expect(await r.text()).toContain('重複候補');
  expect(mock.build).not.toHaveBeenCalled();
 });
 it('returns Excel only when bundle has no unresolved conflict',async()=>{
  mock.reportBundle.mockResolvedValueOnce({rows:[],header:{},sheets:[],names:{file:'test.xlsx'}});
  mock.build.mockResolvedValueOnce(new Uint8Array());
  expect((await GET(request())).status).toBe(200);
  expect(mock.build).toHaveBeenCalledTimes(1);
 });
 it('manager cannot include staff expense data',async()=>{
  auth.role='manager';
  mock.reportBundle.mockResolvedValueOnce({rows:[],header:{},sheets:[],names:{file:'test.xlsx'}});
  mock.build.mockResolvedValueOnce(new Uint8Array());
  try {
   expect((await GET(request())).status).toBe(200);
   expect(mock.reportBundle).toHaveBeenLastCalledWith(2026,12,false);
   expect(mock.build).toHaveBeenLastCalledWith([],{},[],undefined);
  } finally {auth.role='admin';}
 });
});
