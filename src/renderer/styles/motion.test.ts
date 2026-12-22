import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readdirSync(__dirname)
  .filter((f) => f.endsWith('.css'))
  .map((f) => readFileSync(join(__dirname, f), 'utf8'))
  .join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** The properties a `@keyframes` block sets. */
function animated(name: string): string[] {
  const start = css.search(new RegExp(`@keyframes\\s+${name}\\s*\\{`));
  let depth = 0;
  let end = css.indexOf('{', start);
  do {
    if (css[end] === '{') depth++;
    if (css[end] === '}') depth--;
    end++;
  } while (depth > 0);
  return [...css.slice(start, end).matchAll(/(?:^|[{;])\s*([a-z-]+)\s*:/g)].map(
    (m) => m[1]!,
  );
}

describe('what moves for as long as an agent works', () => {
  it('animates only what the compositor moves, never a repaint per frame', () => {
    // Without an end, or for more than ten rounds.
    const long = [...css.matchAll(/animation:\s*([\w-]+)([^;]*);/g)]
      .filter(([, , rest]) => /\binfinite\b|\s\d{2,}(\s|$)/.test(rest!))
      .map((m) => m[1]!);
    expect(long).toContain('navglow-sweep');
    expect(long).toContain('navglow-warm');
    for (const name of long)
      for (const property of animated(name))
        expect(`${name}: ${property}`).toMatch(/: (opacity|transform)$/);
  });
});
