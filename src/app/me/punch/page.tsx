import { Suspense } from 'react';
import { requireUser } from '@/lib/auth';
import { resolveWorkDay, publishedShifts, whoIsWorking } from '@/lib/data';
import { NowWorking } from '@/components/NowWorking';
import { summarizeDay, nextKinds, lastKind, shownPunches, autoBreakDay } from '@/lib/calc';
import { jstParts, hm } from '@/lib/time';
import { PunchPanel } from './PunchPanel';
import { PunchLog, STATE_LABEL } from '@/components/PunchLog';
import { TaskList } from '@/components/TaskList';
import { tasksForStaff, toItem } from '@/lib/tasks';
import { ledgerBrief } from '@/lib/brief-data';
import { LedgerBrief } from '@/components/LedgerBrief';
import { partsText, isSplit } from '@/lib/shift-parts';
import { hopeRequestFor } from '@/lib/hope-notice';
import { PushPrompt } from '@/components/PushToggle';
import { workAlert } from '@/lib/work-rules';
import Link from '@/components/IntentLink';

export default async function PunchPage() {
  const u = await requireUser();
  // 打刻ボタンに必要な本人の実績とシフトだけを先に取得する。
  // 予定表・台帳・全員の勤務状況・希望提出案内は別々に読み込む。
  const day = await resolveWorkDay(u.id);
  const [plan] = await publishedShifts(day.date, day.date, { staffId: u.id });
  const s = summarizeDay(day.punches, { date: day.date, now: day.minute, plan: plan ? { start: plan.start_min, end: plan.end_min } : null });
  const lk = lastKind(shownPunches(day.punches, day.date));
  const autoB = autoBreakDay(day.date);
  const dayWord = day.date === jstParts().date ? '今日' : '前日';
  const planText = plan ? (isSplit(plan.parts) ? partsText(plan.parts) : `${hm(plan.start_min)}〜${hm(plan.end_min)}`) : '';
  const alert = workAlert(day.punches, day.minute, day.date);
  const lastP = day.punches[day.punches.length - 1] as (typeof day.punches)[number] & { via?: string };
  const autoOut = lastP?.kind === 'out' && lastP.via === 'auto' ? lastP.minute : null;
  const hmm = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
  return (
    <div className="narrow">
      {alert.kind === 'break' && (
        <div className="banner bad work-alert" role="alert">
          <span><b>休憩を取ってください。</b>{autoB ? <>出勤から{Math.floor(alert.min / 60)}時間{alert.min % 60}分たちました。まだなら45分以上休んでください。</> : <>休憩なしで{Math.floor(alert.min / 60)}時間{alert.min % 60}分働いています。</>}<b>{hmm(alert.outAt)}</b>になると自動で退勤になります。</span>
        </div>
      )}
      {autoOut !== null && (
        <Link className="banner bad work-alert" href={`/me/calendar?ym=${day.date.slice(0, 7)}&d=${day.date}`}>
          <span><b>{hmm(autoOut)}に自動で退勤にしました。</b>{autoB ? '出勤から9時間（休憩1時間を引いて8時間）' : '休憩なしで8時間'}に達したためです。まだ働いていた場合は、退勤時刻の修正を申請してください。</span>
          <span className="btn primary">修正を申請する</span>
        </Link>
      )}
      <PushPrompt />
      <div className="punchcard">
        <PunchPanel allowed={nextKinds(day.punches, day.date)} breaks={!autoB} reClockIn={lk === 'out'} serverNow={Date.now()} staffId={u.id} />
        <div className="pstate">
          <span className={`stt s-${s.state}`}>{STATE_LABEL[s.state]}</span>
          <span className="sub">{plan ? `${dayWord}のシフト ${planText}` : '今日のシフトはありません'}</span>
        </div>
        {day.punches.length > 0 && (
          <div className="todaylog"><PunchLog punches={shownPunches(day.punches, day.date)} />{s.workMin > 0 && <span className="sub">実働 {Math.floor(s.workMin / 60)}時間{s.workMin % 60}分{autoB && s.breakMin ? `（休憩${s.breakMin}分を引いた時間）` : ''}</span>}</div>
        )}
      </div>
      <Suspense fallback={null}><HopeBanner staffId={u.id} storeId={u.store_id} /></Suspense>
      <Suspense fallback={<p className="sub">予定表・入出荷情報を読み込み中…</p>}>
        <DailySummary staffId={u.id} date={day.date} dayWord={dayWord} hasPlan={!!plan} planText={planText} />
      </Suspense>
      <Suspense fallback={<p className="sub">勤務状況を読み込み中…</p>}>
        <WorkingBoard staffId={u.id} />
      </Suspense>
      <p className="sub" style={{ marginTop: 12 }}>押し間違いや押し忘れは「カレンダー」からその日を選んで、修正を申請してください。</p>
    </div>
  );
}

async function HopeBanner({ staffId, storeId }: { staffId: number; storeId: number | null }) {
  const req = await hopeRequestFor(staffId, storeId);
  return req ? (
    <Link className="banner warn hope-req" href={`/me/hopes?ym=${req.year}-${String(req.month).padStart(2, '0')}`}>
      <span><b>{req.month}月のシフト希望を提出してください</b>{req.deadline && <>（締切 {Number(req.deadline.slice(5, 7))}/{Number(req.deadline.slice(8))}）</>}</span>
      <span className="btn primary">提出する</span>
    </Link>
  ) : null;
}

async function DailySummary({ staffId, date, dayWord, hasPlan, planText }: { staffId: number; date: string; dayWord: string; hasPlan: boolean; planText: string }) {
  const [tasks, ledger] = await Promise.all([tasksForStaff(staffId, date), hasPlan ? ledgerBrief() : Promise.resolve(null)]);
  const brief = hasPlan && ledger ? ledger.byDate.get(date) ?? null : null;
  const showLedger = !!(hasPlan && ledger && (brief || tasks.length > 0));
  if (!tasks.length && !showLedger) return null;
  return (
    <section className="card taskcard brief" aria-label={`${dayWord}のまとめ`}>
      <div className="item-h"><b>{dayWord}のまとめ</b>{hasPlan && <span className="sub">シフト {planText}</span>}</div>
      {tasks.length > 0 && (
        <div className="brief-sec">
          <div className="brief-h"><b>予定表</b>{tasks.some((t) => t.kind === 'task') && <span className="sub">終わった作業はチェック</span>}</div>
          <TaskList items={tasks.map(toItem)} canCheck />
        </div>
      )}
      {showLedger && <div className="brief-sec"><LedgerBrief brief={brief} date={date} receivedAt={ledger!.at} /></div>}
    </section>
  );
}

async function WorkingBoard({ staffId }: { staffId: number }) {
  return <NowWorking initial={await whoIsWorking()} meId={staffId} />;
}
