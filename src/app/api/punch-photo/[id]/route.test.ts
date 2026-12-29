import {beforeEach,describe,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({currentUser:vi.fn(),read:vi.fn()}));
vi.mock('@/lib/auth',()=>({currentUser:m.currentUser}));
vi.mock('@/lib/punch-photo-data',()=>({readPunchPhoto:m.read}));
import {GET} from './route';
const run=(id='1')=>GET(new Request('https://example.test/api/punch-photo/'+id),{params:Promise.resolve({id})});
beforeEach(()=>{m.currentUser.mockReset();m.read.mockReset();});
describe('写真のアクセス制限',()=>{
 it('未ログイン、スタッフと店長はURLを直接開いても取得不可',async()=>{for(const [u,status] of [[null,401],[{id:1,role:'staff'},403],[{id:2,role:'manager'},403]] as const){m.currentUser.mockResolvedValueOnce(u);expect((await run()).status).toBe(status);}expect(m.read).not.toHaveBeenCalled();});
 it('管理者・個別写真にだけ返し、キャッシュしない',async()=>{m.currentUser.mockResolvedValue({id:3,role:'admin'});m.read.mockResolvedValue(Buffer.from([255,216,255,217]));const r=await run();expect(r.status).toBe(200);expect(r.headers.get('cache-control')).toContain('no-store');expect(r.headers.get('content-type')).toBe('image/jpeg');expect(m.read).toHaveBeenCalledWith(3,1);});
 it('不存在/期限切れ/無効打刻は404',async()=>{m.currentUser.mockResolvedValue({id:3,role:'admin'});m.read.mockResolvedValue(null);expect((await run()).status).toBe(404);expect((await run('abc')).status).toBe(404);});
 it('復号または監査記録に失敗した場合は返さない',async()=>{m.currentUser.mockResolvedValue({id:3,role:'admin'});m.read.mockRejectedValue(Error('fail'));expect((await run()).status).toBe(503);});
});
