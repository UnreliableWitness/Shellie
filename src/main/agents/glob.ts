import { pathKey } from '../paths';

const GLOB_CHOICES_MAX = 32;

/** Matches `items` against a pattern with stars. It only ever goes back to the last star, so it cannot run away. */
function matches<P, T>(
  pattern: ArrayLike<P>,
  items: ArrayLike<T>,
  isStar: (p: P) => boolean,
  isSame: (p: P, item: T) => boolean,
): boolean {
  let p = 0;
  let i = 0;
  let star = -1;
  let from = 0;
  while (i < items.length) {
    if (p < pattern.length && isStar(pattern[p]!)) {
      star = p++;
      from = i;
    } else if (p < pattern.length && isSame(pattern[p]!, items[i]!)) {
      p++;
      i++;
    } else if (star >= 0) {
      p = star + 1;
      i = ++from;
    } else return false;
  }
  while (p < pattern.length && isStar(pattern[p]!)) p++;
  return p === pattern.length;
}

const isName = (pattern: string, name: string): boolean =>
  matches(
    pattern,
    name,
    (c) => c === '*',
    (c, d) => c === '?' || c === d,
  );

/** The patterns that `{a,b}` stands for; null when there are too many. */
export function choicesOf(pattern: string): string[] | null {
  const plain: string[] = [];
  const open = [pattern];
  while (open.length > 0) {
    if (open.length + plain.length > GLOB_CHOICES_MAX) return null;
    const one = open.pop()!;
    const choice = /\{([^{},]*,[^{}]*)\}/.exec(one);
    if (!choice) plain.push(one);
    else
      for (const c of choice[1]!.split(','))
        open.push(
          one.slice(0, choice.index) +
            c +
            one.slice(choice.index + choice[0].length),
        );
  }
  return plain;
}

/**
 * A test for paths with `/`: `*` and `?` within a name, `**` for any folders, `{a,b}` for a choice. Null when the
 * pattern has too many choices. Not Node's own `path.matchesGlob`: `{1..3000000}` keeps that busy for ten seconds
 * (measured 2026-12-31), and the pattern comes from a model.
 */
export function globMatcher(
  pattern: string,
): ((file: string) => boolean) | null {
  const patterns = choicesOf(pathKey(pattern).replace(/^\.\//, ''))?.map((p) =>
    p.split('/'),
  );
  if (!patterns) return null;
  return (file) => {
    const names = pathKey(file).split('/');
    return patterns.some((p) => matches(p, names, (s) => s === '**', isName));
  };
}

/** How far a path has come in a set of patterns. */
export type Trail = {
  /** The path, or a folder it is in, fits a pattern. */
  isHit: boolean;
  /** How many names it has. */
  depth: number;
  /** The parts of patterns that the next name may fit. */
  open: number[];
};
export type Trails = {
  start: Trail;
  /** The trail one name further. */
  step: (from: Trail, name: string) => Trail;
  /** True for a folder that a pattern names, letter by letter, on its way to what it closes. */
  isOnTheWay: (at: Trail) => boolean;
};

/**
 * Follows a path name by name through many patterns, given as their names. So a path is gone through once and not
 * again for each folder it is in, and a walk goes on from the folder for each file. The names are compared as they are.
 */
export function globTrails(patterns: string[][]): Trails {
  const HIT: Trail = { isHit: true, depth: 0, open: [] };
  /** The names of all patterns after each other, each pattern closed by an end. */
  const parts = patterns.flatMap((names) => {
    const wild = names.findIndex((name) => /[*?]/.test(name));
    return [
      ...names.map((name, i) => ({
        name,
        at: i,
        isEnd: false,
        isStar: name === '**',
        isWild: /[*?]/.test(name),
        isAfterPlain: wild < 0 || i <= wild,
      })),
      {
        name: '',
        at: names.length,
        isEnd: true,
        isStar: false,
        isWild: false,
        isAfterPlain: false,
      },
    ];
  });
  /** In which call a part was added last, so that none is there twice. */
  const added = new Int32Array(parts.length);
  let calls = 0;
  /** The trail with `wanted` open; `**` may also stand for nothing, which opens the part after it. */
  const trail = (depth: number, wanted: number[]): Trail => {
    calls = (calls + 1) | 0;
    const open: number[] = [];
    for (let n of wanted)
      for (; added[n] !== calls; n++) {
        added[n] = calls;
        const part = parts[n]!;
        if (part.isEnd) return HIT;
        open.push(n);
        if (!part.isStar) break;
      }
    return { isHit: false, depth, open };
  };
  return {
    start: trail(
      0,
      parts.flatMap((part, n) => (part.at === 0 ? [n] : [])),
    ),
    step: (from, name) => {
      if (from.isHit || from.open.length === 0) return from;
      const wanted: number[] = [];
      for (const n of from.open) {
        const part = parts[n]!;
        if (part.isStar) wanted.push(n);
        else if (part.isWild ? isName(part.name, name) : part.name === name)
          wanted.push(n + 1);
      }
      return trail(from.depth + 1, wanted);
    },
    isOnTheWay: (at) =>
      at.open.some((n) => parts[n]!.isAfterPlain && parts[n]!.at === at.depth),
  };
}
