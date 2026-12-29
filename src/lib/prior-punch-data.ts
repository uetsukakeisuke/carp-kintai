import 'server-only';
import {sql} from './db';
import {resolveWorkDay} from './data';
import type {PunchKind} from './calc';
import {priorIssues,type PriorIssue} from './prior-punch';

/** Workday-specific history, never global staff data. No date floor: an older unresolved day remains visible. */
export async function unresolvedPriorPunches(staffId:number, before?:string):Promise<PriorIssue[]>{
  const current=before??(await resolveWorkDay(staffId)).date;
  const [ps,requests]=await Promise.all([
    sql<{work_date:string;kind:PunchKind;minute:number;via:string;original_minute:number|null}[]>`
      with last_events as (
        select distinct on (work_date) work_date, kind
        from punches where staff_id=${staffId} and work_date<${current} and not voided
        order by work_date,minute desc,id desc
      ), suspect_dates as (
        select l.work_date from last_events l
        where l.kind<>'out'
        or exists(select 1 from punches p where p.staff_id=${staffId} and p.work_date=l.work_date and not p.voided and p.kind='out' and p.via='auto' and p.original_minute is null)
        or not exists(select 1 from punches p where p.staff_id=${staffId} and p.work_date=l.work_date and not p.voided and p.kind='in')
        or exists(select 1 from punches p where p.staff_id=${staffId} and p.work_date=l.work_date and not p.voided
          group by p.work_date having count(*) filter(where p.kind='break_start') > count(*) filter(where p.kind='break_end'))
      )
      select p.work_date,p.kind,p.minute,p.via,p.original_minute from punches p
      join suspect_dates s on s.work_date=p.work_date
      where p.staff_id=${staffId} and not p.voided order by p.work_date,p.minute,p.id`,
    sql<{work_date:string;kind:PunchKind;minute:number}[]>`select work_date,kind,minute from correction_requests
      where staff_id=${staffId} and work_date<${current} and status='pending' order by work_date,id`,
  ]);
  return priorIssues(ps,requests,current);
}
