/** One management-menu model for every viewport. Role filtering is presentation only;
 * every existing page/action retains its own server-side authorization. */
export type ManageNavPage = { href: string; label: string; admin?: boolean };
export type ManageNavGroup = { href: string; label: string; icon: string; pages: ManageNavPage[]; also?: string[] };
const GROUPS: ManageNavGroup[] = [
  { href: '/manage/shifts', label: 'シフト', icon: '▦', pages: [
    { href: '/manage/shifts', label: 'シフト作成' },
    { href: '/manage/slots', label: 'シフト枠' },
    { href: '/manage/hopes', label: '希望の提出状況' },
    { href: '/manage/forecast', label: '作業量の予測' },
  ] },
  { href: '/manage/tasks', label: '予定表', icon: '✓', pages: [{ href: '/manage/tasks', label: '予定表' }] },
  { href: '/manage/attendance', label: '勤怠', icon: '◷', pages: [{ href: '/manage/attendance', label: '勤怠実績' }] },
  { href: '/manage/report', label: '給与・経費', icon: '¥', pages: [
    { href: '/manage/report', label: '給与報告' },
    { href: '/manage/my-expenses', label: '自分の領収書申請', admin: true },
    { href: '/manage/staff-expenses', label: '立替経費の承認', admin: true },
    { href: '/manage/expenses', label: '現金・旅費（従来入力）', admin: true },
    { href: '/manage/payslips', label: '給与明細' },
  ] },
  { href: '/manage/staff', label: '管理', icon: '⚙', also: ['/manage/more'], pages: [
    { href: '/manage/staff', label: 'スタッフ・時給' },
    { href: '/manage/settings', label: '店舗・端末' },
    { href: '/manage/notify', label: '通知', admin: true },
    { href: '/manage/api', label: '外部連携（API）', admin: true },
  ] },
];
export function managementNavigation(admin: boolean): ManageNavGroup[] {
  return GROUPS.map(g => {
    const pages = g.pages.filter(p => !p.admin || admin);
    return { ...g, pages, also: [...pages.map(p => p.href), ...(g.also ?? [])] };
  });
}
