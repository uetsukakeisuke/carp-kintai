import { requireUser, isManager } from '@/lib/auth';
import { Shell } from '@/components/Shell';
import { unseenNotices } from '@/lib/slots';
import { hopeRequestFor } from '@/lib/hope-notice';

export const dynamic = 'force-dynamic';

export default async function MeLayout({ children }: { children: React.ReactNode }) {
  const u = await requireUser();
  const [n, req] = await Promise.all([
    unseenNotices(u.id, u.store_id), // 「空きが出ました」のまだ見ていない数（シフト表のタブに出す）
    hopeRequestFor(u.id, u.store_id), // シフト希望の提出依頼（まだ出していないとき、希望のタブに出す）
  ]);
  return <Shell user={u} manager={isManager(u)} area="me" badges={{ '/me/shifts': n, '/me/hopes': req ? 1 : 0 }}>{children}</Shell>;
}
