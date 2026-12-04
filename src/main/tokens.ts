import { timingSafeEqual } from 'node:crypto';

/** Whether `given` is `token`, compared in constant time (for equal lengths). */
export function sameToken(given: string, token: string): boolean {
  const g = Buffer.from(given, 'utf8');
  const mine = Buffer.from(token, 'utf8');
  return mine.length === g.length && timingSafeEqual(mine, g);
}

/** Whether `given` is one of `tokens`; every one is compared, so the time does not tell which matched. */
export function tokenIn(given: unknown, tokens: Iterable<string>): boolean {
  if (typeof given !== 'string') return false;
  let found = false;
  for (const t of tokens) if (sameToken(given, t)) found = true;
  return found;
}
