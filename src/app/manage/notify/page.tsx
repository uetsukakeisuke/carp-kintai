import { requireAdmin } from '@/lib/auth';
import { sql } from '@/lib/db';
import { notifyReady, notifyKeys, APP_ORIGIN, mailTo } from '@/lib/notify';
import { vacancyReady } from '@/lib/slots';
import { MailToForm } from './WebhookForm';
import { WebhookForm } from './WebhookForm';
import { PushToggle } from '@/components/PushToggle';

export const dynamic = 'force-dynamic';
const dt = (d: Date) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(d));
const KIND: Record<string, string> = {
  hope_request: '希望の提出依頼', hope_reminder: '希望の締切前', vacancy: '欠員・空き', shift_change: 'スタッフのシフト変更',
  correction_request: '打刻の修正申請', correction_result: '修正申請の結果', shift_published: 'シフトの公開', test: '試し',
};

export default async function NotifyPage() {
  await requireAdmin();
  if (!(await notifyReady())) return (
    <div className="narrow"><div className="banner warn"><span><b>データベースの準備がまだです。</b>　Supabase の SQL Editor で <code>db/update-2026-12-09-notify.sql</code> を実行すると、この画面が使えるようになります。</span></div></div>
  );
  const [keys, mail, vReady] = await Promise.all([notifyKeys(), mailTo(), vacancyReady()]);
  const [[c], log] = await Promise.all([
    sql<{ people: number; devices: number; total: number }[]>`select count(distinct p.staff_id)::int as people, count(*)::int as devices,
      (select count(*)::int from staff where active) as total from push_subscriptions p join staff s on s.id = p.staff_id and s.active`,
    sql<{ kind: string; title: string; recipients: number; pushed: number; webhook: string | null; created_at: Date }[]>`
      select kind, title, recipients, pushed, webhook, created_at from notify_log order by created_at desc limit 30`,
  ]);
  return (
    <div className="narrow" style={{ display: 'grid', gap: 14 }}>
      <p className="sub" style={{ margin: '-6px 0 0' }}>
        アプリのお知らせを、スマホのポップアップ（通知）と公式LINE「AI工場長」に送ります。送るのは「シフト希望の提出依頼（毎月○日の朝9時・締切2日前）」「欠員が出ました（管理者にはメールも）」「シフトの公開・更新」「打刻の修正申請とその結果」「スタッフによるシフト変更（管理者あて）」です。時給・給与の金額は送りません。
      </p>
      <section className="card">
        <b>スマホの通知（ポップアップ）</b>
        <p className="sub" style={{ margin: '6px 0 0' }}>受け取る設定をした人：<b className="num">{c.people}</b>人 ／ {c.total}人（{c.devices}台）。スタッフはアプリの「設定 → スマホに通知を受け取る」でオンにします。iPhoneはホーム画面に追加したアプリからだけ受け取れます。</p>
      </section>
      <PushToggle />
      <section className="card">
        <b>公式LINE「AI工場長」への送信</b>
        <p className="sub" style={{ margin: '6px 0 10px' }}>AI工場長の受け取り口のURL（三浦さんに聞く）を入れて保存すると、お知らせのたびにそのURLへ内容（JSON）を送ります。誰あての知らせかは名前と従業員コードで送るので、LINEの誰に送るかはAI工場長側で決めます。</p>
        <WebhookForm url={keys?.webhook_url ?? ''} secret={keys?.webhook_secret ?? null} origin={APP_ORIGIN} />
      </section>
      <section className="card">
        <b>欠員のメール（Gmail）</b>
        {!vReady ? <p className="sub" style={{ margin: '6px 0 0' }}>使うには、Supabase の SQL Editor で <code>db/update-2026-12-09-vacancy.sql</code> を実行してください。</p> : (
          <>
            <p className="sub" style={{ margin: '6px 0 10px' }}>スタッフがシフトをやめて欠員が出たとき、このアドレスにもメールで知らせます。メールは「給与明細」画面の Google Apps Script（info@ のアカウント）が5分ごとに Gmail から送ります。スクリプトを貼り直して <code>setup</code> を1回実行してください。</p>
            <MailToForm value={mail ?? ''} />
          </>
        )}
      </section>
      <section className="card">
        <b>最近送った通知</b>
        {!log.length ? <p className="sub" style={{ margin: '6px 0 0' }}>まだありません。</p> : (
          <div className="grid-wrap" style={{ marginTop: 8 }}><table className="tbl stack dense">
            <thead><tr><th>日時</th><th>種類</th><th>内容</th><th>宛先</th><th>スマホ</th><th>AI工場長</th></tr></thead>
            <tbody>{log.map((l, i) => (
              <tr key={i}>
                <td className="num head">{dt(l.created_at)}</td>
                <td data-label="種類">{KIND[l.kind] ?? l.kind}</td>
                <td data-label="内容" className="full">{l.title}</td>
                <td data-label="宛先" className="num">{l.recipients}人</td>
                <td data-label="スマホ" className="num">{l.pushed}台</td>
                <td data-label="AI工場長" className="num">{l.webhook === null ? '—' : /^2\d\d$/.test(l.webhook) ? '送信済み' : `失敗（${l.webhook}）`}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </div>
  );
}
