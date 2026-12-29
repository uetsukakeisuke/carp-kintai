'use server';
import {currentTerminal,currentUser,requireUser} from '@/lib/auth';
import {sql} from '@/lib/db';
import {unresolvedPriorPunches} from '@/lib/prior-punch-data';
import type {PriorIssue} from '@/lib/prior-punch';

export async function myPriorPunchesAction(){
  const u=await requireUser();
  try{return {ok:true as const,issues:await unresolvedPriorPunches(u.id)};}
  catch{return {ok:false as const,error:'過去の打刻を確認できません。今回の実際の打刻は記録できます。'};}
}
/** Same-store terminal only. Shared PIN is not proof of identity. The local face match is not server-side identity proof. Show dates only
 * on that employee's authenticated personal session; shared terminals
 * receive a count-only reminder and personal login route.
 */
export async function terminalPriorPunchesAction(staffId:number){
  const terminal=await currentTerminal();
  if(!terminal||!Number.isSafeInteger(staffId)||staffId<1)return {ok:false as const,error:'店舗端末の利用権限を確認してください。'};
  const [staff]=await sql<{id:number}[]>`select id from staff where id=${staffId} and active and store_id=${terminal.store_id}`;
  if(!staff)return {ok:false as const,error:'この店舗のスタッフではありません。'};
  try{
    const user=await currentUser();
    const issues=await unresolvedPriorPunches(staffId);
    return {ok:true as const,count:issues.filter(x=>!x.pending).length,pending:issues.filter(x=>x.pending).length,issues:user?.id===staffId?issues:[] as PriorIssue[]};
  }catch{return {ok:false as const,error:'過去の打刻を確認できません。今回の実際の打刻は記録できます。'};}
}
