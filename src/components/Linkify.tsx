import { Fragment } from 'react';

// 文の中の URL を押せるリンクにする（http/https だけ）。よく使うサイトは分かりやすい名前で出す
const URL_RE = /https?:\/\/[^\s<>"'「」（）()、。]+/g;

export function linkLabel(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { return raw; }
  const h = u.hostname.replace(/^www\./, ''), p = u.pathname;
  if (h === 'drive.google.com' && p.startsWith('/drive/folders')) return '📁 Googleドライブのフォルダ';
  if (h === 'drive.google.com') return '📎 Googleドライブのファイル';
  if (h === 'docs.google.com' && p.startsWith('/spreadsheets')) return '📊 Googleスプレッドシート';
  if (h === 'docs.google.com' && p.startsWith('/document')) return '📄 Googleドキュメント';
  if (h === 'docs.google.com' && p.startsWith('/presentation')) return '📽 Googleスライド';
  if (h === 'docs.google.com' && p.startsWith('/forms')) return '📝 Googleフォーム';
  if ((h === 'chatgpt.com' || h === 'chat.openai.com') && p.startsWith('/share')) return '💬 ChatGPTの会話';
  if (h === 'youtube.com' || h === 'youtu.be' || h === 'm.youtube.com') return '▶ YouTube';
  if (h === 'claude.ai') return '🔗 Claude';
  const rest = (p + u.search).replace(/\/$/, '');
  return `🔗 ${h}${rest ? (rest.length > 24 ? `${rest.slice(0, 22)}…` : rest) : ''}`;
}

/** 文字の中の URL をリンクに。改行はそのまま（親で white-space: pre-wrap） */
export function Linkify({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?]+$/, '');
    const i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    out.push(
      <a key={i} className="lnk" href={url} target="_blank" rel="noopener noreferrer" title={url} onClick={(e) => e.stopPropagation()}>
        {linkLabel(url)}
      </a>,
    );
    last = i + url.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out.map((x, i) => <Fragment key={i}>{x}</Fragment>)}</>;
}
