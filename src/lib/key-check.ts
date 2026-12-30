import { createHash, timingSafeEqual } from 'node:crypto';

// Isolated dummy-only transport test: never imports database, staff, cookies or real keys.
const NO_STORE = {
  'cache-control': 'private, no-store, max-age=0',
  'pragma': 'no-cache',
  'vary': 'Authorization',
  'x-content-type-options': 'nosniff',
};
const reply = (status: number, method: string) =>
  method === 'HEAD' ? new Response(null, { status, headers: NO_STORE }) :
  Response.json({ ok: status === 200 }, { status, headers: NO_STORE });

export function checkDummyTransport(req: Request, expectedHash: string, validUntil: number, now = Date.now()): Response {
  // Expired or missing configuration fails closed on every method.
  if (!/^[a-f0-9]{64}$/.test(expectedHash) || !Number.isSafeInteger(validUntil) || now >= validUntil) {
    return reply(404, req.method);
  }
  if (req.method !== 'GET') return reply(405, req.method);
  const header = req.headers.get('authorization') ?? '';
  const match = /^Bearer ([\x21-\x7e]{20,128})$/.exec(header);
  // Real customer/staff keys are never accepted or inspected by other systems.
  if (!match || match[1].startsWith('ckme_')) return reply(401, req.method);
  const actual = createHash('sha256').update(match[1], 'utf8').digest();
  const expected = Buffer.from(expectedHash, 'hex');
  return reply(timingSafeEqual(actual, expected) ? 200 : 401, req.method);
}
