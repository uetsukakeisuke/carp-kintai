'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

/** 画面を開いたままでもPINの有効期限を過ぎたら隠す。サーバーでも毎回スタッフIDとPIN鍵を確認。 */
export function PrivateSlipContent({expiresAt, children}: {expiresAt:number;children:ReactNode}) {
  const router = useRouter();
  const [hidden,setHidden] = useState(false);
  useEffect(() => {
    const check = () => {
      if (Date.now() >= expiresAt) { setHidden(true); router.refresh(); }
      else if (document.visibilityState === 'visible') router.refresh();
    };
    const timer = window.setInterval(check,60_000);
    const expiry = window.setTimeout(check,Math.max(0,expiresAt-Date.now()));
    document.addEventListener('visibilitychange',check);
    window.addEventListener('focus',check);
    return () => {window.clearInterval(timer);window.clearTimeout(expiry);document.removeEventListener('visibilitychange',check);window.removeEventListener('focus',check)};
  },[expiresAt,router]);
  return hidden ? null : <>{children}</>;
}
