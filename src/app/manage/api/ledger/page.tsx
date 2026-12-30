import { headers } from 'next/headers';
import Link from '@/components/IntentLink';
import { requireAdmin } from '@/lib/auth';
import { latestSnapshot, ledgerSettings } from '@/lib/ledger';
import { gasLedgerScript } from '@/lib/gas-ledger';
import { ScriptBox } from '../../payslips/PayslipAdmin';
import { SheetForm, RotateLedgerSecret } from '../../orders/OrdersAdmin';
export const dynamic='force-dynamic';
export default async function LedgerConnectionPage(){
  await requireAdmin();
  const [cfg,snap]=await Promise.all([ledgerSettings(),latestSnapshot()]);
  const h=await headers();
  const appUrl=`${h.get('x-forwarded-proto')??'https'}://${h.get('host')}`;
  const setup = (
    <>
      <b>台帳とつなぐ</b>
      <p className="sub" style={{ margin: '4px 0 10px' }}>
        台帳（スプレッドシート）の「受発注履歴」と「取引先一覧」を、1時間ごとにこのアプリへ送ります。読むだけで、台帳を書き換えることはありません。
      </p>
      <ol className="steps">
        <li>
          台帳のURLを貼り付けて「登録」{cfg.sheetId && <span className="ok-t">（登録済み）</span>}
          <div style={{ marginTop: 6 }}><SheetForm has={!!cfg.sheetId} /></div>
        </li>
        <li>台帳を開ける Google アカウントで <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">script.google.com（新しいプロジェクト）</a> を開く。<b>台帳の中のスクリプト（拡張機能 → Apps Script）ではなく、新しいプロジェクト</b>に貼ってください（台帳の今の自動実行には触れません）</li>
        <li>最初から入っている文字をすべて消し、下のスクリプトを「コピー」して貼り付け、保存（💾）</li>
        <li>上の関数の選択欄で <b>setup</b> を選んで「実行」→ Google の許可画面で「許可」</li>
        <li>この画面を開き直すと、台帳の取り込み状況が確認できます。以後は1時間ごとに新しい台帳に入れ替わります</li>
      </ol>
      {cfg.sheetId
        ? <div style={{ marginTop: 10 }}><ScriptBox code={gasLedgerScript(appUrl, cfg.secret, cfg.sheetId)} /></div>
        : <p className="sub" style={{ margin: '10px 0 0' }}>台帳のURLを登録すると、ここにスクリプトが出ます。</p>}
      <p className="sub" style={{ margin: '8px 0 0' }}>スクリプトの中の合言葉（SECRET）は、このアプリに台帳を送るための鍵です。他の人に見せないでください。漏れたときは作り直してください。</p>
      <div style={{ marginTop: 8 }}><RotateLedgerSecret /></div>
    </>
  );


  return <div className="narrow">
    <h1 style={{fontSize:20}}>台帳連携の設定</h1>
    <p className="sub">この画面は設定専用です。受発注の作業指示は予定表へまとめます。</p>
    <Link className="btn" href="/manage/tasks">予定表へ</Link>
    <section className="card" style={{marginTop:12}}>
      <p className="sub">{snap?'最終受信：'+new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',dateStyle:'medium',timeStyle:'short'}).format(new Date(snap.received_at)):'台帳の受信データはまだありません'}</p>
      {setup}
    </section>
  </div>;
}
