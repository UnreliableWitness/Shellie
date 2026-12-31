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

/**
 * A test for paths with `/`: `*` and `?` within a name, `**` for any folders, `{a,b}` for a choice. Null when the
 * pattern has too many choices. Not Node's own `path.matchesGlob`: `{1..3000000}` keeps that busy for ten seconds
 * (measured 2026-12-31), and the pattern comes from a model.
 */
export function globMatcher(
  pattern: string,
): ((file: string) => boolean) | null {
  const plain: string[] = [];
  const open = [pathKey(pattern).replace(/^\.\//, '')];
  while (open.length > 0) {
    if (open.length + plain.length > GLOB_CHOICES_MAX) return null;
    const one = open.pop()!;
    const choice = /\{([^{}]*,[^{}]*)\}/.exec(one);
    if (!choice) plain.push(one);
    else
      for (const c of choice[1]!.split(','))
        open.push(
          one.slice(0, choice.index) +
            c +
            one.slice(choice.index + choice[0].length),
        );
  }
  const patterns = plain.map((p) => p.split('/'));
  const isName = (pattern: string, name: string) =>
    matches(
      pattern,
      name,
      (c) => c === '*',
      (c, d) => c === '?' || c === d,
    );
  return (file) => {
    const names = pathKey(file).split('/');
    return patterns.some((p) => matches(p, names, (s) => s === '**', isName));
  };
}
