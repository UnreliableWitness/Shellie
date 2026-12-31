import { expect, it } from 'vitest';
import { decide } from '../test-helpers/opencodeRules';
import { DENY_GIT } from './opencodeUnattended';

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
