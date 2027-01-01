import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = (name: string) => readFileSync(path.join(__dirname, name), 'utf8');
const rule = (text: string, selector: string) => {
  const at = text.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  return text.slice(at, text.indexOf('}', at));
};

describe('brain.css', () => {
  it('keeps the brain’s terminal under its own bar, where Close is', () => {
    // A terminal fills the nearest box that is positioned; without one that is the window.
    expect(rule(css('shell.css'), '.termview')).toMatch(/position: absolute;/);
    expect(rule(css('brain.css'), '.brain-terminal > :last-child')).toMatch(
      /position: relative;/,
    );
  });
});
