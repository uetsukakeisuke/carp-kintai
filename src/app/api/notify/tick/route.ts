import { NextResponse } from 'next/server';
import { checkImportSecret } from '@/lib/payslips';
import { takeMails } from '@/lib/notify';
import { checkWorkAlerts } from '@/lib/work-alerts';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// info@ の Apps Script が5分ごとに呼ぶ：連続勤務の見回り（休憩のお知らせ・8時間で自動退勤）をして、送るメールを渡す
export async function GET(req: Request) {
  if (!(await checkImportSecret(req.headers.get('x-import-secret')))) return NextResponse.json({ ok: false, error: '合言葉が違います' }, { status: 401 });
  let alerts = { breakAlerts: 0, autoOut: 0 };
  try { alerts = await checkWorkAlerts(true); } catch (e) { console.error('work alerts', (e as Error).message); }
  let mails: { to: string; subject: string; body: string }[] = [];
  try { mails = (await takeMails()).map((m) => ({ to: m.to_addr, subject: m.subject, body: m.body })); } catch { /* 表がまだない */ }
  return NextResponse.json({ ok: true, ...alerts, mails });
}
