import { NextResponse } from 'next/server';
import { checkImportSecret } from '@/lib/payslips';
import { takeMails } from '@/lib/notify';

export const dynamic = 'force-dynamic';

// info@ の Google Apps Script が数分ごとに呼ぶ。送るメールを渡す（合言葉は給与明細の取り込みと同じ）
export async function GET(req: Request) {
  if (!(await checkImportSecret(req.headers.get('x-import-secret')))) return NextResponse.json({ ok: false, error: '合言葉が違います' }, { status: 401 });
  try {
    const mails = await takeMails();
    return NextResponse.json({ ok: true, mails: mails.map((m) => ({ to: m.to_addr, subject: m.subject, body: m.body })) });
  } catch {
    return NextResponse.json({ ok: true, mails: [] }); // 表がまだない
  }
}
