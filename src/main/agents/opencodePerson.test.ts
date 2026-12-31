import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { decide } from '../test-helpers/opencodeRules';
import { testPlatform } from '../test-helpers/shell';
import {
  closedIn,
  narrowed,
  personRules,
  SettingsRefusal,
} from './opencodePerson';
import { ExitError, type runWithInput } from './run';

type Run = typeof runWithInput;
const asked = (run: Run) =>
  personRules(
    { platform: testPlatform(), run },
    { cwd: '/w', env: { A: '1', OPENCODE_CONFIG_CONTENT: '{"mine":1}' } },
  );

const says = (settings: object) =>
  `${JSON.stringify({ agent: {}, ...settings }, null, 2)}\n`;

describe('the person’s rules, as OpenCode says them', () => {
  it('are asked without Shellie’s own, and nothing else is kept', async () => {
    const run = vi.fn<Run>(
      async () =>
        `Welcome back {you}\n${JSON.stringify(
          {
            permission: { read: 'ask' },
            provider: { lab: { options: { x: 'KEY' } } },
            agent: { build: { prompt: 'x', permission: { bash: 'deny' } } },
          },
          null,
          2,
        )}\n`,
    );
    expect(await asked(run)).toEqual({
      every: { read: 'ask' },
      own: { bash: 'deny' },
    });
    const [cmd, o] = run.mock.calls[0];
    expect(cmd.args.join(' ')).toMatch(/debug\W+config/);
    expect(o.env).toMatchObject({ A: '1', OPENCODE_CONFIG_CONTENT: '' });
    expect(cmd.env).toMatchObject({ OPENCODE_CONFIG_CONTENT: '' });
    expect(await asked(async () => says({}))).toEqual({});
  });

  it('are not known when OpenCode fails: the file is named, its text is not', async () => {
    const file = path.join(os.homedir(), 'my cfg', 'opencode.json');
    const fails = (line: string) =>
      asked(async (_, o) => {
        for (const l of [line, '{ "key": "KEY" ', '--- End ---']) o.onLine!(l);
        throw new ExitError('KEY', 1, 'KEY');
      }).catch((e: unknown) => e);
    for (const line of [
      `\u001b[91mError: \u001b[0mConfig file at ${file} is not valid JSON(C): `,
      `Error: Configuration is invalid at ${file}`,
    ]) {
      const e = await fails(line);
      expect(e).toBeInstanceOf(SettingsRefusal);
      expect((e as Error).message).toBe(
        `OpenCode was not started: its settings in ${path.join('~', 'my cfg', 'opencode.json')} cannot be read`,
      );
      expect(JSON.stringify(e)).not.toContain('KEY');
    }
    expect(((await fails('Error: x')) as Error).message).toBe(
      'OpenCode was not started: it could not read its settings',
    );
  });

  it('are those of the default agent, when the person has their own', async () => {
    const agent = {
      build: { permission: { read: 'deny' } },
      mine: { permission: { grep: 'deny' } },
    };
    const has = (more: object) => asked(async () => says({ agent, ...more }));
    expect(await has({ default_agent: 'mine' })).toEqual({
      own: { grep: 'deny' },
    });
    expect(await has({})).toEqual({ own: { read: 'deny' } });
    // One of OpenCode's own.
    expect(await has({ default_agent: 'plan' })).toEqual({});
  });

  it.each([
    ['is not there', {}],
    ['is a helper only', { mine: { mode: 'subagent' } }],
    ['is switched off', { mine: { disable: true } }],
    ['is hidden', { mine: { hidden: true } }],
  ])(
    'keep the run from starting, as in OpenCode, when that agent %s',
    (_, agent) =>
      expect(
        asked(async () => says({ default_agent: 'mine', agent })),
      ).rejects.toThrow(
        /^OpenCode was not started: the default agent in your settings/,
      ),
  );

  it('are found between what a plugin prints', async () => {
    const settings = says({ permission: { read: 'deny' } });
    for (const said of [
      `{ plugin ready\n${settings}`,
      `{"level":"info"}\n{}\n${settings}`,
      `{\n  "a": 1\n}\n${settings}`,
      `${settings}{ bye\n} bye\n`,
      `{ one\n{ two\n${settings.replaceAll('\n', '\r\n')}{"x":1}\n`,
    ])
      expect(await asked(async () => said), said).toEqual({
        every: { read: 'deny' },
      });
  });

  it('are not known when it prints something else', async () => {
    for (const said of [
      '',
      'KEY',
      '{"a": KEY',
      'null',
      '{"a": "KEY"}',
      '{\n"agent": KEY\n}',
    ])
      await expect(asked(async () => said)).rejects.toThrow(
        /^OpenCode was not started: it could not read its settings$/,
      );
  });

  it('says it as before when OpenCode is not there', async () => {
    const gone = new ExitError('not found', 127, '');
    await expect(asked(() => Promise.reject(gone))).rejects.toBe(gone);
  });
});

/** Shellie's own rule for each tool, as in a brain job. */
const RULES: Record<string, unknown> = {
  read: { '*': 'allow', '*.env': 'deny', '*.env.example': 'allow' },
  edit: { '*': 'allow', 'sources/**': 'deny' },
  external_directory: { '*': 'deny', '/repo/**': 'allow' },
  grep: 'allow',
};
type Level = 'every' | 'own';
const both: Level[] = ['every', 'own'];
/** What the person has, where, and what a run may do then. */
const CASES: [string, unknown, Level[], string, string[], string[]][] = [
  // tool, rule, level, name, open, closed
  ['read', { 's/**': 'deny' }, both, 'a place', ['a'], ['s/a', 'x.env']],
  ['read', { 's/**': 'ask' }, both, 'an ask for a place', ['a'], ['s/a']],
  [
    'read',
    { '*': 'deny', 'p/**': 'allow' },
    both,
    'a list',
    ['p/a'],
    ['a', 'p/x.env'],
  ],
  [
    'read',
    { '*': 'ask', 'p/**': 'allow', 'p/s/**': 'ask' },
    both,
    'a list that asks',
    ['p/a'],
    ['a', 'p/s/a'],
  ],
  [
    'read',
    { '*': 'deny', '*.env': 'allow', 'p/**': 'allow' },
    both,
    'what Shellie closes',
    ['p/a'],
    ['x.env'],
  ],
  [
    'read',
    { 's/**': 'deny', '*': 'allow' },
    both,
    'an allow for everything after it',
    ['s/a'],
    ['x.env'],
  ],
  ['read', { 's/**': '***' }, both, 'a hidden rule', ['a'], ['s/a']],
  ['read', 'deny', both, 'the tool', [], ['a', 'x.env.example']],
  ['read', 'ask', both, 'an ask for the tool', [], ['a']],
  ['grep', 'deny', both, 'the tool', [], ['x']],
  ['grep', 'ask', both, 'an ask for the tool', [], ['x']],
  ['grep', { 'pass*': 'deny' }, both, 'a search', ['x'], ['password']],
  ['edit', { 'n/**': 'ask' }, both, 'a place', ['a'], ['n/a', 'sources/a']],
  [
    'edit',
    { '*': 'deny', 'p/**': 'allow', 'sources/**': 'allow' },
    both,
    'a list',
    ['p/a'],
    ['a', 'sources/a'],
  ],
  ['edit', 'ask', both, 'an ask for the tool', ['a'], ['sources/a']],
  ['edit', 'deny', ['every'], 'the tool', ['a'], ['sources/a']],
  [
    'external_directory',
    { '*': 'ask', '~/x/**': 'allow' },
    ['every'],
    'a list',
    ['/repo/a'],
    ['/x'],
  ],
  [
    'external_directory',
    { '/repo/s/**': 'ask' },
    both,
    'a place',
    ['/repo/a'],
    ['/repo/s/a'],
  ],
];

describe('what a run may do with what the person closes', () => {
  it.each(
    CASES.flatMap(([tool, rule, levels, name, open, closed]) =>
      levels.map((l) => [tool, name, l, rule, open, closed] as const),
    ),
  )('%s, %s (%s)', (tool, _, level, rule, open, closed) => {
    const now = (permission: unknown) => ({
      [tool]: narrowed(
        tool,
        RULES[tool],
        { [level]: permission },
        { whole: true },
      ),
    });
    const rules = now({ [tool]: rule });
    for (const p of open) expect(decide(rules, tool, p), p).toBe('allow');
    for (const p of closed) expect(decide(rules, tool, p), p).toBe('deny');
    // A tool that is closed as a whole is not offered.
    if (open.length === 0) expect(rules[tool]).toBe('deny');
  });

  it('counts a rule for every tool too, unless one for the tool comes after it', () => {
    const read = (every: unknown) =>
      narrowed('read', 'allow', { every }, { whole: true });
    expect(read('ask')).toBe('deny');
    expect(read({ '*': 'deny' })).toBe('deny');
    expect(read({ '*': 'ask', read: 'allow' })).toBe('allow');
    expect(read({ 're?d': { 'a/**': 'ask' } })).toEqual({
      '*': 'allow',
      'a/**': 'deny',
    });
  });

  it('is for places only where rules for a whole tool never counted', () => {
    const o = { whole: false };
    const every = { '*': 'ask', edit: 'deny' };
    expect(narrowed('read', 'allow', { every }, o)).toBe('allow');
    expect(narrowed('edit', RULES.edit, { own: every }, o)).toBe(RULES.edit);
    expect(narrowed('grep', 'allow', { every: { grep: 'deny' } }, o)).toBe(
      'deny',
    );
  });

  it('is for the copies of repositories in a folder that is none', () => {
    const read = (rule: unknown) => ({
      read: narrowed(
        'read',
        'allow',
        { every: { read: rule } },
        { whole: false, copies: '*/repos/**' },
      ),
    });
    const list = read({ '*': 'deny', 'p/**': 'allow' });
    for (const [p, action] of [
      ['w/item.md', 'allow'],
      ['w/repos/shop/p/a', 'allow'],
      ['w/repos/shop/a', 'deny'],
    ])
      expect(decide(list, 'read', p), p).toBe(action);
    expect(decide(read({ 's/**': 'deny' }), 'read', 'w/repos/shop/s/a')).toBe(
      'deny',
    );
  });

  it('does not start a run that is left no file to change', () => {
    for (const person of [
      { own: { edit: 'deny' } },
      { every: { edit: { '*': 'deny', 'sources/**': 'allow' } } },
    ])
      expect(() =>
        narrowed('edit', RULES.edit, person, { whole: true }),
      ).toThrow('your own settings of OpenCode leave it no file to change');
    // One that only answers has none to change.
    expect(
      narrowed('edit', 'deny', { own: { edit: 'deny' } }, { whole: true }),
    ).toBe('deny');
  });

  it('knows the home folder', () =>
    expect(
      narrowed(
        'external_directory',
        { '*': 'deny', '/r/**': 'allow' },
        {
          every: {
            external_directory: { '~/a/**': 'deny', '$HOME/b/**': 'ask' },
          },
        },
        { whole: true },
      ),
    ).toEqual({
      '*': 'deny',
      '/r/**': 'allow',
      [`${os.homedir()}/a/**`]: 'deny',
      [`${os.homedir()}/b/**`]: 'deny',
    }));
});

it('tells Shellie’s own tools what the rules of a run close, in any letter case', () => {
  const isClosed = closedIn({
    '*': 'deny',
    read: { '*': 'allow', 'hr/**': 'deny', 'hr/open.md': 'allow' },
    edit: { '*': 'allow', 'sources/**': 'deny' },
  });
  expect(isClosed('read', 'HR/a.md')).toBe(true);
  expect(isClosed('read', 'hr/open.md')).toBe(false);
  expect(isClosed('remove', 'hr/a.md')).toBe(true);
  expect(isClosed('read', 'Sources/a.md')).toBe(false);
  expect(isClosed('remove', 'Sources/a.md')).toBe(true);
  expect(isClosed('remove', 'wiki/a.md')).toBe(false);
  expect(closedIn({ '*': 'deny' })('read', 'a')).toBe(true);
});

it('takes a file by its name from the top of the repository too', () => {
  const isClosed = closedIn(
    {
      read: 'allow',
      edit: { '*': 'allow', 'notes/brain/hr/**': 'deny', 'wiki/x.md': 'deny' },
    },
    'notes/brain',
  );
  expect(isClosed('remove', 'hr/a.md')).toBe(true);
  expect(isClosed('remove', 'wiki/x.md')).toBe(true);
  expect(isClosed('remove', 'wiki/a.md')).toBe(false);
});
