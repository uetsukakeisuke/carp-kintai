import { checkDummyTransport } from '../../../../lib/key-check';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// One-time dummy hash only; each deployment must use an explicit finite UTC deadline.
// Never use or copy an actual credential here.
// Production configuration is scoped to the dummy hash; never publish a supplied hash in GitHub.
// Absolute hard stop: 2026-12-30 21:00 JST even if a configuration is left behind.
const HARD_STOP = Date.parse('2026-12-30T12:00:00Z');
const handle = (req: Request) => {
  const dummyHash = process.env.CARP_DUMMY_TRANSPORT_SHA256 ?? '';
  const configuredExpiry = Number(process.env.CARP_DUMMY_TRANSPORT_EXPIRES_AT_MS ?? '0');
  const expiry = Number.isSafeInteger(configuredExpiry) ? Math.min(configuredExpiry, HARD_STOP) : 0;
  return checkDummyTransport(req, dummyHash, expiry);
};
export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
