export type VersionChoice =
  | { kind: 'newer' | 'exactly'; version: string }
  | { kind: 'any' }
  | { kind: 'written'; text: string };

const NUMBER = '\\d+(?:\\.\\d+)*';
const NEWER = new RegExp(`^(?:>=\\s*)?(${NUMBER})$`);
const EXACTLY = new RegExp(`^=\\s*(${NUMBER})$`);

/** A need's range as the three controls say it; what they cannot say stays `written`, text unchanged. */
export function readVersion(range: string): VersionChoice {
  const t = range.trim();
  if (t === '' || t === '*') return { kind: 'any' };
  const newer = NEWER.exec(t);
  if (newer) return { kind: 'newer', version: newer[1] };
  const exactly = EXACTLY.exec(t);
  if (exactly) return { kind: 'exactly', version: exactly[1] };
  return { kind: 'written', text: range };
}

export function writeVersion(c: VersionChoice): string {
  if (c.kind === 'any') return '*';
  if (c.kind === 'written') return c.text;
  return `${c.kind === 'newer' ? '>=' : '='}${c.version.trim()}`;
}
