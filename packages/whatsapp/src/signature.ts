import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Checks the X-Hub-Signature-256 header Meta adds to every webhook call:
 * "sha256=" + HMAC-SHA256(app secret, raw body). Without it, anyone could post fake messages.
 */
export function isValidSignature(
  rawBody: Buffer | undefined,
  header: string | undefined,
  appSecret: string,
): boolean {
  if (!rawBody || !header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const received = Buffer.from(header.slice('sha256='.length), 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/** Builds the header for a body: used by tests and the local simulator. */
export function sign(rawBody: Buffer | string, appSecret: string): string {
  return 'sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex');
}
