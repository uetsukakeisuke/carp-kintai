import { describe,it,expect,vi } from 'vitest';
const calls=vi.hoisted(()=>({db:vi.fn(async()=>({ok:true}))}));
vi.mock('@/lib/auth',()=>({requireAdmin:async()=>({id:2})}));
vi.mock('@/lib/staff-expenses-data',()=>({decideClaim:calls.db,markClaimSettled:vi.fn(),revokeClaimApproval:vi.fn()}));
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}));
import {decideReceiptAction} from '../app/manage/staff-expenses/actions';
describe('stale review and distinct confirmations',()=>{
 it('normal receipt reviewed=true does not grant payment/report confirmation',async()=>{
  await decideReceiptAction(4,'rejected','2026-12','締後再申請',true);
  expect(calls.db).toHaveBeenLastCalledWith(2,4,'rejected','2026-12','締後再申請',false,false,'');
 });
 it('prior-approval checkbox does not confer closed-month rejection consent',async()=>{
  await decideReceiptAction(4,'rejected','2026-12','締後再申請',true,false,true,'Jan10確認済');
  expect(calls.db).toHaveBeenLastCalledWith(2,4,'rejected','2026-12','締後再申請',false,true,'Jan10確認済');
 });
 it('only the explicit independent closed-month checkbox grants recovery consent',async()=>{
  await decideReceiptAction(4,'rejected','2026-12','締後再申請',false,true);
  expect(calls.db).toHaveBeenLastCalledWith(2,4,'rejected','2026-12','締後再申請',true,false,'');
 });
});
