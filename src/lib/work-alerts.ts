import 'server-only';
import type postgres from 'postgres';
import { sql, audit } from './db';
import { LOCK, punchesBetween, resolveWorkDay, publishedShifts } from './data';
import { autoBreakDay, decideWorkDay } from './calc';
import { addDays, jstParts, dateLabel, hm } from './time';
import { workAlert, dailyLimit, AUTO_OUT_REASON, AUTO_OUT_REASON_B } from './work-rules';
import { shiftDeviation, deviationText } from './shift-deviation';
import { sendNow, notifyReady } from './notify';

// 連続勤務の見回り：休憩なしで6時間を超えた人に「休憩を取ってください」、8時間に達した人は自動で退勤にする。
// 数分ごとに呼ぶ（info@ の Apps Script・アプリを開いたとき）。同じ知らせは1回だけ。
let lastRun = 0;
export async function checkWorkAlerts(force = false): Promise<{ breakAlerts: number; autoOut: number }> {
  if (!force && Date.now() - lastRun < 90_000) return { breakAlerts: 0, autoOut: 0 };
  lastRun = Date.now();
  const t = jstParts();
  const prev = addDays(t.date, -1);
  const [staff, punches, plans] = await Promise.all([
    sql<{ id: number; name: string }[]>`select id, name from staff where active`,
    punchesBetween(prev, t.date),
    publishedShifts(prev,t.date),
  ]);
  const ready = await notifyReady();
  let breakAlerts = 0, autoOut = 0;
  for (const s of staff) {
    const mine = punches.filter((p) => p.staff_id === s.id);
    if (!mine.length) continue;
    const pp = mine.filter((p) => p.work_date === prev), tp = mine.filter((p) => p.work_date === t.date);
    const d = decideWorkDay(t, prev, pp.length ? pp[pp.length - 1].kind : 'none');
    const day = d.date === prev ? pp : tp;
    const plan=plans.find(p=>p.staff_id===s.id && p.work_date===d.date);
    const deviation=shiftDeviation(day,d.date,plan?{start:plan.start_min,end:plan.end_min,parts:plan.parts}:null,d.minute);
    if (ready && deviation.reason!=='none') {
      const body=`${s.name}さん：${deviationText(deviation)}。シフト内・外の実績を確認してください。実際の勤務時間は削りません。`;
      await sendNow({kind:'work_limit',key:`shift-deviation:${s.id}:${d.date}:${deviation.reason}`,title:'シフト外勤務の確認',body,url:'/me/punch',to:{staffIds:[s.id]}});
      await sendNow({kind:'work_limit',key:`shift-deviation-mgr:${s.id}:${d.date}:${deviation.reason}:${deviation.report}`,title:'シフト外勤務の確認',body,url:`/manage/attendance?d=${d.date}`,to:{managers:true}});
    }
    const limit = dailyLimit(day, d.minute, d.date);
    if (ready && limit.kind !== 'none') {
      const stop = limit.kind === 'stop';
      const title = stop ? '勤務8時間：作業終了・退勤を確認' : limit.kind === 'warning' ? '勤務6時間：休憩と退勤予定を確認' : '勤務4時間：勤務時間を確認';
      const detail = limit.estimated ? '（休憩未確認のため、実際より長い場合があります）' : '';
      const body = `1日の累計勤務${Math.floor(limit.workMin / 60)}時間${limit.workMin % 60}分${detail}。${stop ? '作業を終了し実際の退勤時刻を打刻してください。8時間を超えた勤務も正しく記録してください。' : limit.kind === 'warning' ? '休憩を取ったか、退勤予定を確認してください。' : '勤務時間と休憩予定を確認してください。'}`;
      await sendNow({ kind: 'work_limit', key: `work-limit:${s.id}:${d.date}:${limit.kind}`, title, body, url: '/me/punch', to: { staffIds: [s.id] } });
      await sendNow({ kind: 'work_limit', key: `work-limit-mgr:${s.id}:${d.date}:${limit.kind}`, title, body: `${s.name}さん：${body}`, url: `/manage/attendance?d=${d.date}`, to: { managers: true } });
    }
    const a = workAlert(day, d.minute, d.date);
    if (a.kind === 'break' && ready) {
      const start = a.since;
      const r = await sendNow({
        kind: 'break_alert', key: `break:${s.id}:${d.date}:${start}`,
        title: '休憩を取ってください', body: `${autoBreakDay(d.date) ? `出勤から${Math.floor(a.min / 60)}時間${a.min % 60 ? `${a.min % 60}分` : ''}たちました。まだなら45分以上休んでください` : `休憩なしで${Math.floor(a.min / 60)}時間${a.min % 60 ? `${a.min % 60}分` : ''}働いています`}。${hm(a.outAt)}になると仮の退勤記録が入ります。実際の退勤時刻を打刻してください`,
        url: '/me/punch', to: { staffIds: [s.id] }, data: { date: d.date, since: hm(start), autoOutAt: hm(a.outAt) },
      });
      if (!r.skipped) breakAlerts++;
    }
    if (a.kind === 'auto_out') {
      const done = await autoClockOut(s.id, d.date, a.at);
      if (!done) continue;
      autoOut++;
      const why = autoBreakDay(d.date) ? '出勤から9時間（休憩1時間を引いて8時間）' : '休憩なしで8時間';
      if (ready) {
        await sendNow({
          kind: 'auto_out', key: `auto_out:${s.id}:${d.date}:${a.at}`,
          title: '8時間で自動退勤処理しました（仮退勤）', body: `${dateLabel(d.date)} ${why}に達したため、${hm(a.at)}に仮の退勤を登録しました。実際の退勤時刻と休憩を「カレンダー」から確認・修正申請してください。8時間を超えていても実際の時間を申請してください`,
          url: `/me/calendar?ym=${d.date.slice(0, 7)}&d=${d.date}`, to: { staffIds: [s.id] }, data: { date: d.date, at: hm(a.at) },
        });
        await sendNow({
          kind: 'auto_out', key: `auto_out_mgr:${s.id}:${d.date}:${a.at}`,
          title: '仮の退勤記録を入れました（8時間）', body: `${s.name}さん ${dateLabel(d.date)} ${hm(a.at)}（${why}）。実際の退勤・休憩時間を本人に確認し、給与確定前に修正してください`,
          url: '/manage/attendance', to: { managers: true }, data: { staffId: s.id, date: d.date, at: hm(a.at) },
        });
      }
    }
  }
  return { breakAlerts, autoOut };
}

/** 8時間ちょうどの時刻で退勤を入れる（打刻と同じ順番待ちの中で、まだ勤務中なら） */
async function autoClockOut(staffId: number, date: string, at: number): Promise<boolean> {
  const ok = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK.punch}, ${staffId})`;
    const day = await resolveWorkDay(staffId, new Date(), tx as unknown as postgres.Sql);
    if (day.date !== date) return false;
    const a = workAlert(day.punches, day.minute, date);
    if (a.kind !== 'auto_out' || a.at !== at) return false;
    const [st] = await tx<{ store_id: number | null }[]>`select store_id from staff where id = ${staffId}`;
    await tx`insert into punches (staff_id, store_id, work_date, kind, minute, via, correction_reason)
      values (${staffId}, ${st?.store_id ?? null}, ${date}, 'out', ${at}, 'auto', ${autoBreakDay(date) ? AUTO_OUT_REASON_B : AUTO_OUT_REASON})`;
    return true;
  });
  if (ok) await audit(null, 'auto_clock_out', { staffId, date, minute: at });
  return ok;
}
