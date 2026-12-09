'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { saveWebhookAction, renewWebhookSecretAction, testWebhookAction, saveMailToAction, testMailAction } from '@/app/actions';
import { useToast } from '@/components/Toast';
import { call, timedOut } from '@/lib/call';

export function WebhookForm({ url, secret, origin }: { url: string; secret: string | null; origin: string }) {
  const [v, setV] = useState(url);
  const [show, setShow] = useState(false);
  const [pending, start] = useTransition();
  const [toast, node] = useToast();
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) => start(async () => {
    const r = await call(fn);
    toast(r.ok ? r.message ?? '完了しました' : r.error);
    if (!r.ok && !timedOut(r)) router.refresh();
  });
  const copy = async (t: string) => { try { await navigator.clipboard.writeText(t); toast('コピーしました'); } catch { toast('コピーできませんでした。長押しで選んでください'); } };
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <label htmlFor="hook-url" className="sub">送り先のURL（https://〜）</label>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <input id="hook-url" className="in" style={{ flex: '1 1 260px', minWidth: 0 }} value={v} placeholder="https://（AI工場長の受け取り口）" onChange={(e) => setV(e.target.value)} />
        <button className="btn primary" disabled={pending || v === url} onClick={() => run(() => saveWebhookAction(v))}>保存</button>
      </div>
      {url && secret && (
        <>
          <div className="sub">
            合言葉（署名の鍵）：{show ? <code style={{ wordBreak: 'break-all' }}>{secret}</code> : '●●●●●●●●'}{' '}
            <button className="btn ghost" onClick={() => setShow((x) => !x)}>{show ? '隠す' : '表示'}</button>{' '}
            <button className="btn ghost" onClick={() => copy(secret)}>コピー</button>
          </div>
          <p className="sub" style={{ margin: 0 }}>三浦さんにこの合言葉を伝えてください。届いた内容が本物か（このアプリから送られたか）を確かめるのに使います。LINEなど人の目に触れる場所には貼らないでください。</p>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="btn" disabled={pending} onClick={() => run(testWebhookAction)}>試しに送る</button>
            <button className="btn ghost" disabled={pending} onClick={() => run(renewWebhookSecretAction)}>合言葉を作り直す</button>
          </div>
        </>
      )}
      <p className="sub" style={{ margin: 0 }}>受け取り方の説明は「AI工場長 連携仕様書」にあります。送信元：{origin}</p>
      {node}
    </div>
  );
}

export function MailToForm({ value }: { value: string }) {
  const [v, setV] = useState(value);
  const [pending, start] = useTransition();
  const [toast, node] = useToast();
  return (
    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
      <label htmlFor="mail-to" className="sub" style={{ flexBasis: '100%' }}>送り先のメールアドレス</label>
      <input id="mail-to" className="in" type="email" style={{ flex: '1 1 260px', minWidth: 0 }} value={v} placeholder="例：info@（会社のアドレス）" onChange={(e) => setV(e.target.value)} />
      <button className="btn primary" disabled={pending || v === value} onClick={() => start(async () => { const r = await call(() => saveMailToAction(v)); toast(r.ok ? r.message ?? '保存しました' : r.error); })}>保存</button>
      {value && <button className="btn" disabled={pending} onClick={() => start(async () => { const r = await call(testMailAction); toast(r.ok ? r.message ?? '用意しました' : r.error); })}>テストメールを送る</button>}
      {node}
    </div>
  );
}
