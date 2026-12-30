import Link from '@/components/IntentLink';
import { Suspense } from 'react';
import { logoutAction } from '@/app/actions';
import { NavLinks, SubNav, type NavGroup } from './NavLinks';
import { managementNavigation } from '@/lib/manage-navigation';

type NavItem = NavGroup & { short?: string; icon?: string; bottom?: boolean; tab?: boolean; also?: string[]; admin?: boolean };
export const STAFF_NAV: NavItem[] = [
  { href: '/me/punch', label: '打刻', icon: '◷' },
  { href: '/me/calendar', label: 'カレンダー', icon: '▦' },
  { href: '/me/hopes', label: 'シフト希望', short: '希望', icon: '✎' },
  { href: '/me/shifts', label: 'みんなのシフト', short: 'シフト表', icon: '☰' },
  { href: '/me/payslips', label: '給与明細', short: '明細', icon: '¥' },
  { href: '/me/expenses', label: '経費・旅費精算', short: '経費', icon: '▤' },
  { href: '/me/settings', label: '設定', icon: '⚙' },
];
export function Shell({ user, manager, area, badges, children }: {
  user: { name: string; role?: string }; manager: boolean; area: 'me' | 'manage'; badges?: Record<string, number>; children: React.ReactNode;
}) {
  const admin = user.role === 'admin';
  const nav = area === 'me' ? STAFF_NAV : managementNavigation(admin);
  return (
    <div className={`area-${area}`}>
      <header className="top"><div className="top-in">
        <Link className="brand" href="/">カープ勤怠</Link>
        {manager && (
          <nav className="seg" aria-label="画面の切り替え">
            <Link href="/manage/shifts" aria-current={area === 'manage' ? 'page' : undefined}>管理</Link>
            <Link href="/me/punch" aria-current={area === 'me' ? 'page' : undefined}>打刻</Link>
          </nav>
        )}
        <div className="who">
          <details className="usermenu">
            <summary aria-label="メニュー">{user.name}</summary>
            <div className="menu">
              <div className="who-name">{user.name} さん</div>
              {manager && <Link href="/pin">パスワード（4桁）を変える</Link>}
              <form action={logoutAction}><button type="submit">ログアウト</button></form>
            </div>
          </details>
        </div>
      </div></header>
      <div className="wrap">
        {area === 'manage' ? <NavLinks items={nav} className="manage-primary" responsive badges={badges} /> : <NavLinks items={nav} className="tabs bnav-tabs" badges={badges} />}
        {area === 'manage' && <Suspense fallback={null}><SubNav groups={nav.filter((n) => n.pages?.length)} badges={badges} /></Suspense>}
        {children}
      </div>
      {/* ナビは触れたときだけ先読みし、複数の動的画面の同時取得で打刻を待たせない */}
      {area === 'me' && <NavLinks items={nav} className="botnav" bottom badges={badges} prefetchAll={false} />}
    </div>
  );
}
