import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.join(__dirname, 'sky.css'), 'utf8');
/** The declarations of the rule whose selector list is exactly `selector`. */
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
};

describe('sky.css', () => {
  it('draws the threads over the other cards and under the card they come from', () => {
    expect(rule('.sky-threads')).toMatch(/z-index: 1;/);
    expect(
      rule(
        ".sky-parts > .sky-part.is-lit,\n.sky-parts > .sky-part[aria-pressed='true']",
      ),
    ).toMatch(/z-index: 2;/);
  });
});
