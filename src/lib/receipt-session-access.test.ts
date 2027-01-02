import {beforeEach,describe,it,expect,vi} from 'vitest';
const state=vi.hoisted(()=>({user:null as null|{id:number,role:'staff'|'manager'|'admin'},reads:[] as [number,boolean,number][],writes:[] as number[],modes:[] as boolean[]}));
vi.mock('@/lib/auth',()=>({
 currentUser:async()=>state.user,
 requireUser:async()=>{if(!state.user)throw Error('login required');return state.user;},
 requireAdmin:async()=>{if(state.user?.role!=='admin')throw Error('admin required');return state.user;}
}));
vi.mock('@/lib/staff-expenses-data',()=>({
 receiptFile:async(staffId:number,admin:boolean,id:number)=>{
  state.reads.push([staffId,admin,id]);
  return (admin||staffId===id)&&id<=3?{image_name:'fake.png',image_mime:'image/png',image_data:Buffer.from([1,2,3])}:null;
 },
 submitClaim:async(staffId:number,_raw:unknown,_file:File,adminMode=false)=>{state.writes.push(staffId);state.modes.push(adminMode);return {ok:true,id:7};}
}));
vi.mock('next/cache',()=>({revalidatePath:()=>undefined}));
import {GET} from '../app/api/staff-receipts/[id]/route';
import {submitReceiptAction,submitAdminReceiptAction} from '../app/me/expenses/actions';
const req=(id:string)=>GET(new Request('https://example.invalid/api/staff-receipts/'+id),{params:Promise.resolve({id})});
beforeEach(()=>{state.user=null;state.reads.length=0;state.writes.length=0;state.modes.length=0;});
const form=()=>{const fd=new FormData();fd.set('staff_id','99');fd.set('receipt',new File([new Uint8Array([1,2,3])],'fake.png'));return fd;};
describe('receipt access uses logged-in session, not secondary PIN',()=>{
 it('anonymous receipt not read and no-store',async()=>{const r=await req('1');expect(r.status).toBe(401);expect(r.headers.get('cache-control')).toContain('no-store');expect(state.reads).toEqual([]);});
 it('staff A sees own receipt without additional PIN, cannot see B',async()=>{state.user={id:1,role:'staff'};const r=await req('1');expect(r.status).toBe(200);expect(r.headers.get('cache-control')).toContain('no-store');expect(r.headers.get('content-security-policy')).toContain('sandbox');expect((await req('2')).status).toBe(404);expect(state.reads).toEqual([[1,false,1],[1,false,2]]);});
 it('staff B cannot broaden scope with receipt ID',async()=>{state.user={id:2,role:'staff'};expect((await req('1')).status).toBe(404);expect((await req('2')).status).toBe(200);});
 it('manager is not an administrator for receipt image access',async()=>{state.user={id:3,role:'manager'};expect((await req('1')).status).toBe(404);expect((await req('3')).status).toBe(200);expect(state.reads.every(x=>x[1]===false)).toBe(true);});
 it('authenticated admin retains existing company review access',async()=>{state.user={id:3,role:'admin'};const r=await req('1');expect(r.status).toBe(200);expect(state.reads).toEqual([[3,true,1]]);});
 it('invalid receipt id returns 404 without reading anything',async()=>{state.user={id:1,role:'staff'};const r=await req('abc');expect(r.status).toBe(404);expect(r.headers.get('cache-control')).toContain('no-store');expect(state.reads).toEqual([]);});
 it('anonymous submission rejected before database',async()=>{await expect(submitReceiptAction(form())).rejects.toThrow('login required');expect(state.writes).toEqual([]);});
 it('all authenticated roles submit strictly under their session ID regardless of form staff_id',async()=>{
  for(const [id,role] of [[1,'staff'],[2,'staff'],[3,'manager'],[4,'admin']] as const){state.user={id,role};expect(await submitReceiptAction(form())).toMatchObject({ok:true});}
  expect(state.writes).toEqual([1,2,3,4]);expect(state.modes).toEqual([false,false,false,false]);
 });
});

it('admin entry requires actual admin auth, not spoofed fields; own identity preserved',async()=>{
 const f=form();f.set('expense_target_month','2026-12');f.set('role','admin');
 for(const role of ['staff','manager'] as const){state.user={id:1,role};await expect(submitAdminReceiptAction(f)).rejects.toThrow('admin required');}
 expect(state.writes).toEqual([]);
 state.user={id:4,role:'admin'};
 await submitReceiptAction(f);await submitAdminReceiptAction(f);
 expect(state.writes).toEqual([4,4]);expect(state.modes).toEqual([false,true]);
});
