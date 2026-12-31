import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { decide } from '../test-helpers/opencodeRules';
import {
  AGENT,
  DENY_GIT,
  DENY_OPENCODE,
  inEveryCase,
  onlyTools,
  real,
} from './opencodeUnattended';

const SPELLINGS = [
  '.git',
  '.Git',
  '.gIt',
  '.giT',
  '.GIt',
  '.GiT',
  '.gIT',
  '.GIT',
];

it('closes git’s own files in every letter case, at any depth, and nothing else', () => {
  const rules = { edit: { '*': 'allow', ...DENY_GIT } };
  for (const name of SPELLINGS)
    for (const p of [name, `${name}/config`, `a/b/${name}`, `a/${name}/x/y`])
      expect(decide(rules, 'edit', p), p).toBe('deny');
  for (const p of ['.gitignore', '.github/x', 'git', 'a.git'])
    expect(decide(rules, 'edit', p), p).toBe('allow');
});

it('closes OpenCode’s own files in every letter case, at any depth, and nothing else', () => {
  // The last rule that fits wins, whatever goes before.
  const rules = {
    edit: {
      '*': 'deny',
      '**': 'allow',
      '../data/**': 'allow',
      ...DENY_OPENCODE,
    },
  };
  const mixed = (name: string, n: number) =>
    [...name]
      .map((c, i) => ((n >> (i % 8)) & 1 ? c.toUpperCase() : c))
      .join('');
  for (let n = 0; n < 256; n++)
    for (const name of ['.opencode', 'opencode.json', 'opencode.jsonc'])
      for (const at of ['', 'a/b/', '../data/']) {
        const p = at + mixed(name, n);
        const file = name === '.opencode' ? `${p}/plugin/x.js` : p;
        expect(decide(rules, 'edit', file), file).toBe('deny');
      }
  for (const p of ['opencode.json', 'opencode.jsonc'].flatMap(inEveryCase))
    expect(decide(rules, 'edit', p), p).toBe('deny');
  for (const p of [
    'opencode.md',
    'docs/opencode.json.md',
    'settings.json',
    'openapi3.json',
    'src/ObjectId.java',
    'src/objectId.java',
    'overcast.html',
    '.circleci/config.yml',
    '.apm/rules/x.md',
    'tsconfig.json',
    '.opencode-notes/x',
    'src/opencode/x.json',
  ])
    expect(decide(rules, 'edit', p), p).toBe('allow');
});

it('opens only the tools it is given, beside those to read', () => {
  const { permission } = onlyTools({
    edit: 'deny',
    bash: { 'git log*': 'allow' },
  }).agent[AGENT];
  for (const t of ['mine_look', 'own', 'webfetch', 'task'])
    expect(decide(permission, t, 'x'), t).toBe('deny');
  expect(decide(permission, 'external_directory', '/x/*')).toBe('deny');
  for (const t of ['read', 'glob', 'grep', 'list', 'skill'])
    expect(decide(permission, t, 'a.md'), t).toBe('allow');
  expect(decide(permission, 'read', 'a/.env')).toBe('deny');
  expect(decide(permission, 'bash', 'git log -1')).toBe('allow');
  expect(decide(permission, 'bash', 'ls')).toBe('deny');
  expect(
    decide(onlyTools({ read: 'deny' }).agent[AGENT].permission, 'read', 'a'),
  ).toBe('deny');
});

it('keeps Shellie’s own tools open, whatever the person closes', () => {
  const every = { '*': 'deny', read: 'allow' };
  const { permission } = onlyTools({}, { every }, ['ours_x']).agent[AGENT];
  expect(decide(permission, 'ours_x', 'a')).toBe('allow');
  expect(decide(permission, 'grep', 'a')).toBe('deny');
});

it('gives a real path as the disk spells it', () => {
  const root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-real-')),
  );
  try {
    fs.mkdirSync(path.join(root, 'Data'));
    const other = path.join(root, 'data');
    // On a disk that tells letter case apart there is no such folder.
    expect(real(other)).toBe(
      fs.existsSync(other) ? path.join(root, 'Data') : other,
    );
    expect(real(path.join(root, 'none'))).toBe(path.join(root, 'none'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

it('does not start a run that would write without reading', () => {
  const job = (every: unknown) =>
    onlyTools({ edit: { '*': 'allow' } }, { every });
  for (const every of ['ask', { read: 'deny' }])
    expect(() => job(every)).toThrow('leave it no file to read');
  expect(() => job({ '*': 'ask', read: 'allow' })).not.toThrow();
  expect(() => onlyTools({ edit: 'deny' }, { every: 'ask' })).not.toThrow();
});
