import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadConfig, loadTrusted, readJson } from './start.mjs';
import { dataWith, str } from './state.mjs';

it('reads the owner’s settings from .github/agents', () => {
  expect(loadConfig().botLogin).toMatch(/\S/);
  expect(loadTrusted().owner).toBe('unreliablewitness');
});

it('reads a JSON file, and null when there is none', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'agents-start-')), 'a.json');
  expect(readJson(file)).toBeNull();
  writeFileSync(file, '{"a":1}');
  expect(readJson(file)).toEqual({ a: 1 });
});

it('defuses only the tags it is given', () => {
  const data = dataWith(/<(\/?)(spec)\b/gi);
  expect(data('</spec><b>')).toBe('&lt;/spec><b>');
  expect(data(null)).toBe('');
});

it('takes only a text that says something', () => {
  expect([str('a'), str('  '), str(1)]).toEqual([true, false, false]);
});
