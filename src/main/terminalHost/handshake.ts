import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The handshake that opens a connection to the terminal host proves to each side that the other holds the token,
 * without the token travelling: the client sends a nonce, the host answers with a proof of it and a nonce of its own,
 * the client answers that one. A program that took the address first (on Windows, a pipe name anyone can create)
 * gets neither the token nor a proof it can use; each side names itself in its proofs, so one cannot be sent back.
 */

/** 32 random bytes, hex. */
export const newNonce = (): string => randomBytes(32).toString('hex');

export const isNonce = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

/** HMAC-SHA256 of `<side>:<nonce>` keyed with the token, hex. */
export function handshakeProof(
  token: string,
  side: 'host' | 'client',
  nonce: string,
): string {
  return createHmac('sha256', token).update(`${side}:${nonce}`).digest('hex');
}

/** Whether `given` is `side`'s proof of `nonce` with this token; compared in constant time. */
export function proofMatches(
  given: unknown,
  token: string,
  side: 'host' | 'client',
  nonce: string,
): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(handshakeProof(token, side, nonce));
  return a.length === b.length && timingSafeEqual(a, b);
}
