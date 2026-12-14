import { currentUser } from '@/lib/auth';
import { readFile } from '@/lib/task-files';

export const dynamic = 'force-dynamic';

// 予定表の添付（画像・PDF）を見る。ログインしている人のうち、見てよい人だけ
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const u = await currentUser();
  if (!u) return new Response('ログインしてください', { status: 401 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return new Response('見つかりません', { status: 404 });
  const f = await readFile(u, id);
  if (!f) return new Response('見つかりません', { status: 404 });
  return new Response(new Uint8Array(f.data), {
    headers: {
      'Content-Type': f.mime,
      'Content-Length': String(f.data.length),
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      // 画像はほかに何も動かないように閉じ込める（PDFは閉じ込めるとブラウザのPDF表示が止まるので、種類を中身で確かめたうえで出す）
      ...(f.mime === 'application/pdf' ? {} : { 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox" }),
    },
  });
}
