import { expect, it } from 'vitest';
import { decide } from '../test-helpers/opencodeRules';
import { DENY_GIT, DENY_OPENCODE, inEveryCase } from './opencodeUnattended';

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
