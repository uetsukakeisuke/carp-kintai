'use client';
import { useEffect, useState, useTransition } from 'react';
import { pushKeyAction, subscribePushAction, unsubscribePushAction, testPushAction } from '@/app/actions';
import { useToast } from '@/components/Toast';
import { call } from '@/lib/call';

// スマホの通知（ポップアップ）を受け取る／止める。
// iPhone はホーム画面に追加したアプリからでないと通知を受け取れないので、そのときは追加の手順を出す。
type State = 'loading' | 'unsupported' | 'ios-browser' | 'denied' | 'off' | 'on';
const DISMISS = 'kintai-push-dismissed';

function b64ToBytes(s: string) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
async function currentSub() {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
function detect(): Promise<State> | State {
  if (typeof window === 'undefined') return 'loading';
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return 'ios-browser';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return currentSub().then((s) => (s ? 'on' : 'off'), () => 'off');
}

export function usePush() {
  const [state, setState] = useState<State>('loading');
  const [pending, start] = useTransition();
  const [toast, node] = useToast();
  useEffect(() => { void Promise.resolve(detect()).then(setState); }, []);
  const on = () => start(async () => {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setState(perm === 'denied' ? 'denied' : 'off'); toast('通知が許可されませんでした'); return; }
      const k = await call(pushKeyAction);
      if (!k.ok || !('key' in k) || !k.key) { toast(k.ok ? '通知の準備ができていません' : k.error); return; }
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('/sw.js'));
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(k.key) }));
      const r = await call(() => subscribePushAction(sub.toJSON() as never, navigator.userAgent));
      toast(r.ok ? r.message ?? '通知をオンにしました' : r.error);
      if (r.ok) setState('on');
    } catch {
      toast('通知をオンにできませんでした。もう一度お試しください');
    }
  });
  const off = () => start(async () => {
    const s = await currentSub().catch(() => null);
    if (s) { await call(() => unsubscribePushAction(s.endpoint)); await s.unsubscribe().catch(() => {}); }
    setState('off'); toast('このスマホの通知を止めました');
  });
  const test = () => start(async () => { const r = await call(testPushAction); toast(r.ok ? r.message ?? '送りました' : r.error); });
  return { state, pending, on, off, test, node };
}

/** 設定画面の「スマホに通知を受け取る」 */
export function PushToggle() {
  const { state, pending, on, off, test, node } = usePush();
  return (
    <div className="card push-card">
      <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <b>スマホに通知を受け取る</b>
        {state === 'on' && <span className="flag f-ok">オン</span>}
      </div>
      <p className="sub" style={{ margin: '6px 0 8px' }}>シフトの空き・シフト希望の提出依頼・打刻の修正の結果などを、ポップアップでお知らせします。</p>
      {state === 'loading' && <span className="sub">確かめています…</span>}
      {state === 'off' && <button className="btn primary" disabled={pending} onClick={on}>通知を受け取る</button>}
      {state === 'on' && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" disabled={pending} onClick={test}>試しに通知を送る</button>
          <button className="btn ghost" disabled={pending} onClick={off}>このスマホの通知を止める</button>
        </div>
      )}
      {state === 'ios-browser' && (
        <div className="sub">
          iPhoneでは、ホーム画面に追加したアプリから通知をオンにします。
          <ol style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            <li>Safariの共有ボタン（□に↑）→「ホーム画面に追加」</li>
            <li>ホーム画面の「カープ勤怠」から開く</li>
            <li>「設定」でもう一度「通知を受け取る」を押す</li>
          </ol>
        </div>
      )}
      {state === 'denied' && <p className="sub" style={{ margin: 0 }}>通知がブロックされています。スマホの設定 → 通知（またはブラウザのサイトの設定）で「カープ勤怠」の通知を許可してから、もう一度開いてください。</p>}
      {state === 'unsupported' && <p className="sub" style={{ margin: 0 }}>このブラウザは通知に対応していません。iPhoneはSafari、AndroidはChromeで開いてください。</p>}
      {node}
    </div>
  );
}

/** 打刻画面の案内（まだ通知をオンにしていない人に1回だけ。閉じたら出さない） */
export function PushPrompt() {
  const { state, pending, on, node } = usePush();
  const [hide, setHide] = useState(true);
  useEffect(() => { try { setHide(localStorage.getItem(DISMISS) === '1'); } catch { setHide(false); } }, []);
  if (hide || (state !== 'off' && state !== 'ios-browser')) return node;
  const close = () => { setHide(true); try { localStorage.setItem(DISMISS, '1'); } catch { /* 閉じるだけ */ } };
  return (
    <div className="banner push-prompt">
      <span><b>通知をオンにしませんか？</b> シフトの空きや提出依頼がポップアップで届きます。
        {state === 'ios-browser' && <>（iPhoneはホーム画面に追加したアプリの「設定」から）</>}</span>
      <span className="row" style={{ gap: 6 }}>
        {state === 'off' && <button className="btn primary" disabled={pending} onClick={on}>オンにする</button>}
        <button className="btn ghost" onClick={close}>あとで</button>
      </span>
      {node}
    </div>
  );
}
