import { requireAdmin } from '@/lib/auth';
import { redirect } from 'next/navigation';
// 旧受発注報告URL。業務指示は予定表へ統合し、台帳の連携設定・バックグラウンド処理は維持。
export default async function OrdersPage(){
  await requireAdmin();
  redirect('/manage/tasks');
}
