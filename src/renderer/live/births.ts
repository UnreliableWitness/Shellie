import type { LivePage } from '../../shared/liveView';

type Line = LivePage['lines'][number];

/** A tick is a fifth of a second; they count round, so a line's byte can hold one. */
const TICK_MS = 200;
const ROUND = 250;
/** As long as a new line glows. */
const FRESH_MS = 18_000;
/** What came between two looks lands line by line over this time, in its order. */
const SPREAD_MS = 2600;

/** Indent, length and kind of a page's lines, as main gives them for files. */
export function lineMarksOf(lines: readonly Line[]): Uint8Array {
  const out = new Uint8Array(lines.length * 4);
  lines.forEach((l, i) => {
    const text = l.text.replaceAll('\t', '    ');
    const indent = Math.min(99, text.length - text.trimStart().length);
    const length = Math.min(100, text.trimEnd().length) - indent;
    out[i * 4] = indent;
    out[i * 4 + 1] = Math.max(0, length);
    out[i * 4 + 2] = /^\s*(?:\/\/|\/?\*)/.test(text) ? 1 : 0;
  });
  return out;
}

/**
 * When each line of a bot's pages came: what is there at the first look was there before, what a later look has more
 * is new. A line that only moved is no new one.
 */
export class Births {
  private readonly pages = new Map<string, { text: string; born: number }[]>();
  private isStarted = false;
  private until = 0;

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** The tick at which each line was born; 0 for one from before, or long enough ago. */
  of(key: string, lines: readonly Line[]): number[] {
    const now = this.now();
    const before = this.pages.get(key);
    const known = new Map<string, number[]>();
    for (const l of before ?? []) {
      const own = known.get(l.text);
      if (own) own.push(l.born);
      else known.set(l.text, [l.born]);
    }
    const isFirst = before === undefined && !this.isStarted;
    const fresh = lines.map((l) => {
      const was = known.get(l.text)?.shift();
      return isFirst || !l.changed || l.text.trim() === '' ? 0 : (was ?? null);
    });
    const count = fresh.filter((b) => b === null).length;
    let k = 0;
    const born = fresh.map((b) =>
      b === null ? now + (SPREAD_MS * k++) / Math.max(1, count) : b,
    );
    if (count > 0) this.until = now + SPREAD_MS + FRESH_MS;
    this.pages.set(
      key,
      lines.map((l, i) => ({ text: l.text, born: born[i]! })),
    );
    return born.map((b) =>
      b > 0 && now - b < FRESH_MS * 2
        ? 1 + (Math.floor(b / TICK_MS) % (ROUND - 1))
        : 0,
    );
  }

  /** Forgets the pages that are gone. From here on a page that comes is new. */
  keep(keys: readonly string[]): void {
    this.isStarted = keys.length > 0;
    for (const k of this.pages.keys())
      if (!keys.includes(k)) this.pages.delete(k);
  }

  /** The line that landed last, of these pages. */
  last(keys: readonly string[]): { page: number; line: number } | null {
    const now = this.now();
    let best: { page: number; line: number } | null = null;
    let at = 0;
    keys.forEach((key, page) =>
      this.pages.get(key)?.forEach((l, line) => {
        if (l.born > at && l.born <= now) {
          at = l.born;
          best = { page, line };
        }
      }),
    );
    return best;
  }

  get areFresh(): boolean {
    return this.now() < this.until;
  }

  /** This moment as a tick, with its fraction. */
  tick(now = this.now()): number {
    return 1 + ((now / TICK_MS) % (ROUND - 1));
  }
}
