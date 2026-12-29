import { showingDetails } from '@/lib/initial-view';
import { punchPhotosEnabled } from '@/lib/punch-photo-data';
import { Suspense } from 'react';
import { requireUser } from '@/lib/auth';
import { resolveWorkDay, publishedShifts, whoIsWorking } from '@/lib/data';
import { NowWorking } from '@/components/NowWorking';
import { summarizeDay, lastKind, shownPunches, autoBreakDay } from '@/lib/calc';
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
import { workAlert, isProvisionalOut, allowedActualPunches } from '@/lib/work-rules';
import { DailyLimitBanner } from './DailyLimitBanner';
import Link from '@/components/IntentLink';

export default async function PunchPage({searchParams}:{searchParams:Promise<{detail?:string}>}) {
  const [u,sp] = await Promise.all([requireUser(),searchParams]);
  const detailed=showingDetails(sp.detail);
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
  const autoOuts = day.punches.filter(isProvisionalOut);
  const hmm = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`;
  return (
    <div className="narrow punch-home">
      <DailyLimitBanner punches={day.punches.map(({ kind, minute, via, original_minute }) => ({ kind, minute, via, original_minute }))} plan={plan ? {start:plan.start_min,end:plan.end_min,parts:plan.parts}:null} date={day.date} minute={day.minute} serverNow={Date.now()} />
      {alert.kind === 'break' && (
        <div className="banner bad work-alert" role="alert">
          <span><b>休憩を取ってください。</b>{autoB ? <>出勤から{Math.floor(alert.min / 60)}時間{alert.min % 60}分たちました。まだなら45分以上休んでください。</> : <>休憩なしで{Math.floor(alert.min / 60)}時間{alert.min % 60}分働いています。</>}<b>{hmm(alert.outAt)}</b>になると仮の退勤記録が入ります。実際の退勤時刻を打刻してください。</span>
        </div>
      )}
      {autoOuts.length > 0 && (
        <Link className="banner bad work-alert" href={`/me/calendar?ym=${day.date.slice(0, 7)}&d=${day.date}`}>
          <span><b>8時間で自動退勤処理しました（仮退勤・打刻忘れ確認）</b> 仮の退勤 {autoOuts.map(p => hmm(p.minute)).join('・')}。いま実際に退勤する場合は「退勤」を押してください。すでに退勤していた場合は、正しい退勤・休憩時間を修正申請してください。</span>
          <span className="btn primary">修正を申請する</span>
        </Link>
      )}
      <div className="punchcard">
        <div className="pstate">
          <span className={`stt s-${s.state}`}>{STATE_LABEL[s.state]}</span>
          <span className="sub">{plan ? `${dayWord}のシフト ${planText}` : '今日のシフトはありません'}</span>
        </div>
        <PunchPanel photosEnabled={punchPhotosEnabled()} allowed={allowedActualPunches(day.punches, day.date)} breaks={!autoB} reClockIn={lk === 'out'} serverNow={Date.now()} staffId={u.id} />
        {day.punches.length > 0 && (
          <div className="todaylog"><PunchLog punches={shownPunches(day.punches, day.date)} />{s.workMin > 0 && <span className="sub">実働 {Math.floor(s.workMin / 60)}時間{s.workMin % 60}分{autoB && s.breakMin ? `（休憩${s.breakMin}分を引いた時間）` : ''}</span>}</div>
        )}
      </div>
      <PushPrompt />
      <Suspense fallback={null}><HopeBanner staffId={u.id} storeId={u.store_id} /></Suspense>
      <Suspense fallback={<p className="sub">予定表・入出荷情報を読み込み中…</p>}>
        <DailySummary staffId={u.id} date={day.date} dayWord={dayWord} hasPlan={!!plan} planText={planText} includeLedger={detailed} />
      </Suspense>
      <div className="attendance-quick"><Link className="btn ghost" href={detailed?"/me/punch":"/me/punch?detail=1"}>{detailed?"打刻中心の表示に戻す":"全員の勤務状況・入出荷情報を表示"}</Link></div>
      {detailed && <Suspense fallback={<p className="sub">勤務状況を読み込み中…</p>}><WorkingBoard staffId={u.id} /></Suspense>}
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

async function DailySummary({ staffId, date, dayWord, hasPlan, planText, includeLedger }: { staffId: number; date: string; dayWord: string; hasPlan: boolean; planText: string; includeLedger:boolean }) {
  const [tasks, ledger] = await Promise.all([tasksForStaff(staffId, date), hasPlan && includeLedger ? ledgerBrief() : Promise.resolve(null)]);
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
