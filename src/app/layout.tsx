import type { Metadata, Viewport } from 'next';
import './globals.css';
import { SwRegister } from './sw-register';
import { StuckBanner } from '@/components/StuckBanner';
import { ToastHost } from '@/components/Toast';
import { Suspense } from 'react';
import { FontStyles } from './font-styles';

// サーバーの処理は30秒で打ち切る（止まった処理が後ろの操作を待たせ続けないように。初期値は最大300秒）
export const maxDuration = 30;
const FONTS = '/fonts/v1/fonts.css';

export const metadata: Metadata = {
  title: 'カープ勤怠',
  description: '株式会社カープエージェンシーのシフト・勤怠管理',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'カープ勤怠', statusBarStyle: 'default' },
  icons: { icon: '/icons/icon-192.png', apple: '/icons/apple-touch-icon.png' },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover',
  themeColor: [{ media: '(prefers-color-scheme: light)', color: '#FFFFFF' }, { media: '(prefers-color-scheme: dark)', color: '#1A2029' }],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <head>
        <noscript><link rel="stylesheet" href={FONTS} /></noscript>
      </head>
      <body>
        {children}
        <StuckBanner />
        <ToastHost />
        <Suspense fallback={null}><FontStyles /></Suspense>
        <SwRegister />
      </body>
    </html>
  );
}
