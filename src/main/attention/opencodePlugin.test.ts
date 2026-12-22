import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OPENCODE_PLUGIN_SOURCE,
  lostConfig,
  opencodeConfigContent,
} from './opencodePlugin';

type Hooks = { event?: (i: { event: unknown }) => Promise<void> };
type PluginFn = (input: unknown) => Promise<Hooks>;

const ENV = {
  SHELLIE_ATTENTION_URL: 'http://127.0.0.1:1/v1/attention',
  SHELLIE_ATTENTION_TOKEN: 'tok',
  SHELLIE_TERMINAL_ID: 'term-1',
};

let plugin: PluginFn;
const posts: unknown[] = [];

beforeEach(async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-oc-'));
  const file = path.join(dir, `p${Date.now()}${Math.random()}.mjs`);
  writeFileSync(file, OPENCODE_PLUGIN_SOURCE);
  const mod = (await import(pathToFileURL(file).href)) as Record<
    string,
    unknown
  >;
  expect(Object.keys(mod)).toEqual(['ShellieAttention']);
  plugin = mod.ShellieAttention as PluginFn;
  posts.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (
        url: string,
        init: { headers: Record<string, string>; body: string },
      ) => {
        posts.push({
          url,
          token: init.headers['x-shellie-token'],
          ...JSON.parse(init.body),
        });
        return new Response('{}');
      },
    ),
  );
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const fire = async (hooks: Hooks, type: string, properties: unknown) =>
  hooks.event?.({ event: { type, properties } });

describe('ShellieAttention plugin', () => {
  it('maps permission, question, status and error events', async () => {
    const h = await plugin({});
    await fire(h, 'permission.asked', {
      sessionID: 's',
      permission: 'bash',
      patterns: ['rm -rf dist'],
    });
    await fire(h, 'permission.replied', { sessionID: 's', reply: 'once' });
    await fire(h, 'question.asked', { sessionID: 's', questions: [] });
    await fire(h, 'session.status', {
      sessionID: 's',
      status: { type: 'busy' },
    });
    await fire(h, 'session.status', {
      sessionID: 's',
      status: { type: 'idle' },
    });
    await fire(h, 'session.idle', { sessionID: 's' });
    await fire(h, 'session.error', { sessionID: 's', error: { name: 'Boom' } });
    expect(posts).toEqual([
      expect.objectContaining({
        token: 'tok',
        terminalId: 'term-1',
        state: 'blocked',
        kind: 'permission',
        message: 'bash: rm -rf dist',
      }),
      expect.objectContaining({ state: 'working' }),
      expect.objectContaining({ state: 'blocked', kind: 'question' }),
      expect.objectContaining({ state: 'working' }),
      expect.objectContaining({ state: 'done' }),
      expect.objectContaining({
        state: 'done',
        kind: 'error',
        message: 'Boom',
      }),
    ]);
  });

  it('lets a child session block and unblock, but ignores its status', async () => {
    const h = await plugin({});
    await fire(h, 'session.created', {
      sessionID: 'c',
      info: { id: 'c', parentID: 's' },
    });
    await fire(h, 'session.status', {
      sessionID: 'c',
      status: { type: 'idle' },
    });
    expect(posts).toEqual([]);
    await fire(h, 'permission.asked', { sessionID: 'c', permission: 'edit' });
    await fire(h, 'permission.asked', { sessionID: 'c', permission: 'bash' });
    await fire(h, 'permission.replied', { sessionID: 'c' });
    expect(posts).toEqual([
      expect.objectContaining({
        state: 'blocked',
        kind: 'permission',
        message: 'edit',
      }),
      expect.objectContaining({
        state: 'blocked',
        kind: 'permission',
        message: 'bash',
      }),
      expect.objectContaining({ state: 'working' }),
    ]);
  });

  it('does nothing outside Shellie and survives fetch failures', async () => {
    vi.stubEnv('SHELLIE_ATTENTION_URL', '');
    expect(await plugin({})).toEqual({});
    vi.stubEnv('SHELLIE_ATTENTION_URL', ENV.SHELLIE_ATTENTION_URL);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('down');
      }),
    );
    const h = await plugin({});
    await expect(
      fire(h, 'session.idle', { sessionID: 's' }),
    ).resolves.toBeUndefined();
  });
});

describe('opencodeConfigContent', () => {
  it('creates or appends the plugin entry', () => {
    expect(opencodeConfigContent(undefined, '/p.js')).toBe(
      '{"plugin":["/p.js"]}',
    );
    expect(
      JSON.parse(
        opencodeConfigContent('{"model":"x","plugin":["a"]}', '/p.js')!,
      ),
    ).toEqual({ model: 'x', plugin: ['a', '/p.js'] });
  });

  it('leaves invalid content alone', () => {
    expect(opencodeConfigContent('not json', '/p.js')).toBeUndefined();
    expect(opencodeConfigContent('[1]', '/p.js')).toBeUndefined();
  });
});

describe('opencodeConfigContent instructions', () => {
  it("adds the shellie run instructions file next to the developer's own", () => {
    expect(
      JSON.parse(opencodeConfigContent(undefined, '/p.js', '/run.md')!),
    ).toEqual({ plugin: ['/p.js'], instructions: ['/run.md'] });
    expect(
      JSON.parse(
        opencodeConfigContent(
          '{"instructions":["AGENTS.md"]}',
          '/p.js',
          '/run.md',
        )!,
      ),
    ).toEqual({ plugin: ['/p.js'], instructions: ['AGENTS.md', '/run.md'] });
    expect(opencodeConfigContent(undefined, '/p.js')).toBe(
      '{"plugin":["/p.js"]}',
    );
  });
});

describe('opencodeConfigContent deny', () => {
  it('is unchanged without paths', () => {
    expect(opencodeConfigContent(undefined, '/p.js', undefined, [])).toBe(
      opencodeConfigContent(undefined, '/p.js'),
    );
  });

  it('adds permission deny entries', () => {
    const c = JSON.parse(
      opencodeConfigContent(undefined, '/p.js', undefined, ['.env'])!,
    );
    expect(c.permission.read).toEqual({ '.env': 'deny' });
    expect(c.permission.bash['cat .env*']).toBe('deny');
  });

  it("keeps the developer's own permissions, turning a plain action into a pattern map", () => {
    const c = JSON.parse(
      opencodeConfigContent(
        '{"permission":{"read":"allow","bash":{"git *":"allow"},"edit":"ask"}}',
        '/p.js',
        undefined,
        ['.env'],
      )!,
    );
    expect(c.permission.edit).toBe('ask');
    expect(c.permission.read).toEqual({ '*': 'allow', '.env': 'deny' });
    expect(c.permission.bash['git *']).toBe('allow');
    expect(c.permission.bash['type .env*']).toBe('deny');
  });
});

describe('opencodeConfigContent without the plugin', () => {
  it('still carries the deny entries, and nothing at all without them', () => {
    expect(
      JSON.parse(opencodeConfigContent(undefined, null, undefined, ['.env'])!),
    ).toMatchObject({ permission: { read: { '.env': 'deny' } } });
    expect(
      JSON.parse(
        opencodeConfigContent('{"model":"x"}', null, undefined, ['.env'])!,
      ).model,
    ).toBe('x');
    expect(opencodeConfigContent(undefined, null)).toBeUndefined();
    expect(opencodeConfigContent('{"model":"x"}', null)).toBeUndefined();
  });

  it('is undefined when the developer value is not JSON, which the caller can report', () => {
    expect(
      opencodeConfigContent('nope', null, undefined, ['.env']),
    ).toBeUndefined();
  });
});

describe('opencodeConfigContent brain', () => {
  it('lets the tab read the brain folder and denies editing it', () => {
    const c = JSON.parse(
      opencodeConfigContent(undefined, '/p.js', undefined, [], '/b')!,
    );
    expect(c.permission.external_directory).toEqual({ '/b/**': 'allow' });
    expect(c.permission.edit).toEqual({ '/b/**': 'deny' });
    expect(c.permission.read).toBeUndefined();
  });

  it("puts the brain's edit deny after the developer's own edit rules, which stay", () => {
    const c = JSON.parse(
      opencodeConfigContent(
        '{"permission":{"edit":{"/b/**":"allow","*":"allow"},"external_directory":"ask"}}',
        null,
        undefined,
        ['.env'],
        '/b',
      )!,
    );
    expect(Object.entries(c.permission.edit)).toEqual([
      ['*', 'allow'],
      ['/b/**', 'deny'],
    ]);
    expect(c.permission.external_directory).toEqual({
      '*': 'ask',
      '/b/**': 'allow',
    });
    expect(c.permission.read).toEqual({ '.env': 'deny' });
  });

  it("denies editing the brain by its path from the tab's folder, which is how OpenCode matches edit rules", () => {
    const c = JSON.parse(
      opencodeConfigContent(undefined, null, undefined, [], '/b/acme', [
        '/w/t1',
        '/private/w/t1',
      ])!,
    );
    expect(c.permission.external_directory).toEqual({ '/b/acme/**': 'allow' });
    // The absolute deny stays too: it costs nothing and covers a later OpenCode that matches absolute patterns.
    expect(Object.entries(c.permission.edit)).toEqual([
      ['../../b/acme/**', 'deny'],
      ['../../../b/acme/**', 'deny'],
      ['/b/acme/**', 'deny'],
    ]);
  });

  it('writes a Windows brain folder with forward slashes, from the tab and absolute, also on another drive', () => {
    const c = JSON.parse(
      opencodeConfigContent(undefined, null, undefined, [], 'C:\\b\\acme', [
        'C:\\w\\t1',
        'D:\\w\\t2',
      ])!,
    );
    expect(c.permission.external_directory).toEqual({
      'C:/b/acme/**': 'allow',
    });
    expect(Object.entries(c.permission.edit)).toEqual([
      ['../../b/acme/**', 'deny'],
      ['C:/b/acme/**', 'deny'],
    ]);
    expect(JSON.stringify(c.permission)).not.toContain('\\\\');
  });

  it('denies a brain inside the worktree by its folder in it', () => {
    const c = JSON.parse(
      opencodeConfigContent(undefined, null, undefined, [], '/w/t1/brain', [
        '/w/t1',
      ])!,
    );
    expect(Object.entries(c.permission.edit)).toEqual([
      ['brain/**', 'deny'],
      ['/w/t1/brain/**', 'deny'],
    ]);
  });

  it("never denies a worktree's own files when the worktree is inside the brain", () => {
    for (const [brain, worktree] of [
      ['/b', '/b/wt'],
      ['/b', '/b'],
      ['C:\\b', 'C:\\b\\wt'],
    ]) {
      const c = JSON.parse(
        opencodeConfigContent(undefined, null, undefined, [], brain, [
          worktree,
        ])!,
      );
      expect(c.permission.edit ?? {}).toEqual({});
    }
  });

  it('keeps a plain edit action as the catch-all before the deny', () => {
    const c = JSON.parse(
      opencodeConfigContent(
        '{"permission":{"edit":"ask"}}',
        null,
        undefined,
        [],
        '/b',
      )!,
    );
    expect(Object.entries(c.permission.edit)).toEqual([
      ['*', 'ask'],
      ['/b/**', 'deny'],
    ]);
  });
});

describe('lostConfig', () => {
  it('names what a tab loses, never "0 secret files"', () => {
    expect(lostConfig(2, false)).toBe('not applied: 2 secret file denies');
    expect(lostConfig(1, true)).toBe(
      "not applied: 1 secret file deny, the brain folder's read access and edit deny",
    );
    expect(lostConfig(0, true)).toBe(
      "not applied: the brain folder's read access and edit deny",
    );
    expect(lostConfig(0, false)).toBe('not applied: the attention plugin');
  });
});

describe('opencodeConfigContent and the brain agent', () => {
  const agent = {
    description: 'Answers.',
    prompt: 'You only read.',
    model: null,
  };
  it('adds a subagent that only reads, with the brain folder', () => {
    const c = JSON.parse(
      opencodeConfigContent(
        undefined,
        null,
        undefined,
        [],
        '/b',
        ['/w'],
        agent,
      )!,
    ) as { agent: Record<string, Record<string, unknown>> };
    expect(c.agent.brain).toEqual({
      description: 'Answers.',
      mode: 'subagent',
      prompt: 'You only read.',
      permission: { edit: 'deny', bash: 'deny', webfetch: 'deny' },
    });
  });
  it("carries the brain's own model and keeps the developer's agents", () => {
    const c = JSON.parse(
      opencodeConfigContent(
        '{"agent":{"mine":{"mode":"primary"}}}',
        null,
        undefined,
        [],
        '/b',
        ['/w'],
        { ...agent, model: 'opencode/big-pickle' },
      )!,
    ) as { agent: Record<string, Record<string, unknown>> };
    // Only the brain's edit deny is added to it.
    const { permission, ...mine } = c.agent.mine;
    expect(mine).toEqual({ mode: 'primary' });
    expect(permission).toEqual({
      'ed?t': { '../b/**': 'deny', '/b/**': 'deny' },
    });
    expect(c.agent.brain.model).toBe('opencode/big-pickle');
  });
  it("leaves a brain agent of the developer's own alone, and adds none without the folder", () => {
    const own = JSON.parse(
      opencodeConfigContent(
        '{"agent":{"brain":{"prompt":"mine"}}}',
        null,
        undefined,
        [],
        '/b',
        ['/w'],
        agent,
      )!,
    ) as { agent: Record<string, Record<string, unknown>> };
    const { permission, ...mine } = own.agent.brain;
    expect(mine).toEqual({ prompt: 'mine' });
    expect(Object.keys(permission as object)).toEqual(['ed?t']);
    expect(
      opencodeConfigContent(
        undefined,
        '/p.js',
        undefined,
        [],
        undefined,
        [],
        agent,
      ),
    ).not.toContain('"agent"');
  });
});

describe('opencodeConfigContent task folder', () => {
  const folders = {
    read: ['/d/p/tasks/t1', '/d/p/repos', '/home/me/api'],
    denyEdit: ['/d/p/repos', '/home/me/api'],
  };

  it('lets the tab read the task folder, repos/ and own folders, and edit only the task folder', () => {
    const c = JSON.parse(
      opencodeConfigContent(
        undefined,
        null,
        undefined,
        [],
        undefined,
        ['/d/p/tasks/t1/web'],
        undefined,
        folders,
      )!,
    );
    expect(c.permission.external_directory).toEqual({
      '/d/p/tasks/t1/**': 'allow',
      '/d/p/repos/**': 'allow',
      '/home/me/api/**': 'allow',
    });
    expect(Object.entries(c.permission.edit)).toEqual([
      ['../../../repos/**', 'deny'],
      ['../../../../../home/me/api/**', 'deny'],
      ['/d/p/repos/**', 'deny'],
      ['/home/me/api/**', 'deny'],
    ]);
  });

  it('denies reading a folder last, over every allow and the developer’s own rules', () => {
    const c = JSON.parse(
      opencodeConfigContent(
        JSON.stringify({ permission: { read: 'allow', '*': 'allow' } }),
        null,
        undefined,
        [],
        undefined,
        ['/d/p/tasks/t1/web'],
        undefined,
        { read: ['/d'], denyEdit: [], denyRead: ['/d/p/local'] },
      )!,
    );
    expect(Object.entries(c.permission.external_directory)).toEqual([
      ['/d/**', 'allow'],
      ['/d/p/local/**', 'deny'],
    ]);
    expect(Object.entries(c.permission.read)).toEqual([
      ['*', 'allow'],
      ['../../../local/**', 'deny'],
      ['/d/p/local/**', 'deny'],
    ]);
    expect(c.permission.bash).toMatchObject({ 'cat /d/p/local/*': 'deny' });
  });

  it.each([
    [{ read: 'ask', bash: { 'rm *': 'ask' }, '*': 'allow' }, 'allow'],
    [{ read: 'allow', '*': 'ask' }, 'ask'],
  ])(
    'puts its rules last at the top level, and a rule after the developer’s own still counts',
    (own, base) => {
      const c = JSON.parse(
        opencodeConfigContent(
          JSON.stringify({ permission: { edit: 'ask', ...own } }),
          null,
          undefined,
          ['.env'],
          undefined,
          ['/d/p/tasks/t1/web'],
          undefined,
          { ...folders, denyRead: ['/d/p/local'] },
        )!,
      );
      expect(Object.keys(c.permission)).toEqual([
        '*',
        'read',
        'edit',
        'bash',
        'external_directory',
        // The same denies once more, under keys no config has: they land last in the developer's own file too.
        'r?ad',
        'ed?t',
        'ba?h',
        'external?directory',
      ]);
      for (const k of ['read', 'edit', 'bash', 'external_directory']) {
        const rules = Object.entries(c.permission[k]);
        // What the developer's order gave the tool, then only Shellie's.
        const star = rules.findIndex(([p]) => p === '*');
        if (k in own || k === 'edit') expect(rules[star]).toEqual(['*', base]);
        expect(
          rules
            .slice(star + 1)
            .every(([, a]) => a !== base || k === 'external_directory'),
        ).toBe(true);
        expect(rules.at(-1)![1]).toBe('deny');
      }
    },
  );

  it('writes Windows folders with forward slashes', () => {
    const c = JSON.parse(
      opencodeConfigContent(
        undefined,
        null,
        undefined,
        [],
        undefined,
        ['C:\\d\\p\\tasks\\t1\\web'],
        undefined,
        {
          read: ['C:\\d\\p\\tasks\\t1', 'C:\\d\\p\\repos'],
          denyEdit: ['C:\\d\\p\\repos'],
        },
      )!,
    );
    expect(c.permission.external_directory).toEqual({
      'C:/d/p/tasks/t1/**': 'allow',
      'C:/d/p/repos/**': 'allow',
    });
    expect(Object.entries(c.permission.edit)).toEqual([
      ['../../../repos/**', 'deny'],
      ['C:/d/p/repos/**', 'deny'],
    ]);
    expect(JSON.stringify(c.permission)).not.toContain('\\\\');
  });

  it('keeps the brain and secret denies beside the folders', () => {
    const c = JSON.parse(
      opencodeConfigContent(
        undefined,
        null,
        undefined,
        ['.env'],
        '/b',
        ['/d/p/tasks/t1/web'],
        undefined,
        folders,
      )!,
    );
    expect(c.permission.read).toEqual({ '.env': 'deny' });
    expect(c.permission.external_directory['/b/**']).toBe('allow');
    expect(c.permission.edit['/b/**']).toBe('deny');
    expect(c.permission.edit['/d/p/repos/**']).toBe('deny');
  });

  it('names the folders in what a tab loses', () => {
    expect(lostConfig(0, false, true)).toBe(
      "not applied: the task folder's read access and edit denies",
    );
  });
});

describe("opencodeConfigContent over the developer's opencode.json", () => {
  type Rules = Record<string, unknown>;
  type Config = {
    permission?: Rules;
    agent?: Record<string, { permission?: Rules }>;
  };
  /** OpenCode's merge: into the file's own key order, new keys last (checked with 1.19.3). */
  const merge = (a: Rules, b: Rules): Rules => {
    const out: Rules = { ...a };
    for (const [k, v] of Object.entries(b))
      out[k] =
        v && typeof v === 'object'
          ? merge(
              typeof out[k] === 'string'
                ? { '*': out[k] }
                : ((out[k] as Rules) ?? {}),
              v as Rules,
            )
          : v;
    return out;
  };
  const glob = (p: string, x: string) =>
    new RegExp(
      `^${p
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.')}$`,
    ).test(x);
  /** The action the last matching rule gives, the agent's own rules after the general ones. */
  const actionOf = (c: Config, agent: string, tool: string, file: string) => {
    let action = 'ask';
    for (const rules of [c.permission, c.agent?.[agent]?.permission])
      for (const [key, v] of Object.entries(rules ?? {}))
        if (glob(key, tool))
          for (const [p, a] of typeof v === 'string'
            ? [['*', v]]
            : Object.entries(v as Record<string, string>))
            if (glob(p, file)) action = a;
    return action;
  };
  const file: Config = {
    permission: { read: 'ask', '*': 'allow' },
    agent: {
      mine: { permission: { read: 'allow', '*': 'allow' } },
      strict: { permission: { '*': 'deny' } },
      build: { permission: { read: 'ask', '*': 'allow' } },
    },
  };
  const content = (names: string[], rules = {}) =>
    merge(
      file as Rules,
      JSON.parse(
        opencodeConfigContent(
          undefined,
          null,
          undefined,
          ['.env'],
          undefined,
          ['/d/p/tasks/t1/web'],
          undefined,
          {
            read: ['/d/p/repos'],
            denyEdit: ['/d/p/repos'],
            denyRead: ['/d/p/local'],
          },
          new Map<string, unknown[]>([
            ...names.map((n): [string, unknown[]] => [n, []]),
            ...Object.entries(rules as Record<string, unknown[]>),
          ]),
        )!,
      ),
    ) as Config;

  it.each(['build', 'plan', 'mine', 'strict', 'general'])(
    'a later "*": "allow" never opens a denied file to the %s agent',
    (agent) => {
      const c = content(['mine', 'strict', 'build']);
      expect(actionOf(c, agent, 'read', '.env')).toBe('deny');
      expect(actionOf(c, agent, 'read', '/d/p/local/api/.env')).toBe('deny');
      expect(actionOf(c, agent, 'bash', 'cat .env')).toBe('deny');
      expect(actionOf(c, agent, 'edit', '../../../repos/api/x.ts')).toBe(
        'deny',
      );
      expect(
        actionOf(c, agent, 'external_directory', '/d/p/local/api/.env'),
      ).toBe('deny');
    },
  );

  it('leaves every other rule as the developer wrote it', () => {
    const c = content(['mine', 'strict', 'build']);
    for (const agent of ['build', 'plan', 'mine', 'strict'])
      for (const [tool, f] of [
        ['read', 'src/a.ts'],
        ['bash', 'npm test'],
        ['edit', 'src/a.ts'],
        ['webfetch', 'https://x'],
      ])
        expect(actionOf(c, agent, tool, f)).toBe(
          actionOf(file, agent, tool, f),
        );
  });

  it('writes nothing for a tool an agent is denied outright: OpenCode would show it that tool again', () => {
    const c = content([], {
      noBash: [{ '*': 'allow', bash: 'deny' }],
      noEdit: [{ edit: { 'a.ts': 'allow', '*': 'deny' } }],
      nothing: ['deny'],
      both: [{ bash: 'deny' }, { bash: { 'rm *': 'deny' } }],
      // These are not denied outright: a later rule opens it, or may once the two files are merged.
      opened: [{ bash: 'deny', '*': 'allow' }],
      some: [{ bash: { '*': 'deny', 'git *': 'allow' } }],
      either: [{ bash: 'deny' }, { '*': 'allow', bash: 'deny' }],
    });
    const late = (n: string) => Object.keys(c.agent?.[n]?.permission ?? {});
    expect(late('noBash')).toEqual(['r?ad', 'ed?t', 'external?directory']);
    expect(late('noEdit')).toEqual(['r?ad', 'ba?h', 'external?directory']);
    expect(late('nothing')).toEqual([]);
    expect(late('both')).not.toContain('ba?h');
    for (const n of ['opened', 'some', 'either'])
      expect(late(n)).toContain('ba?h');
  });

  it('reads the rules of an agent in the developer’s own inline config too', () => {
    const c = JSON.parse(
      opencodeConfigContent(
        '{"agent":{"mine":{"permission":{"bash":"deny"}},"old":{"tools":{"bash":false}}}}',
        null,
        undefined,
        ['.env'],
      )!,
    ) as Config;
    expect(Object.keys(c.agent!.mine.permission!)).toEqual(['bash', 'r?ad']);
    expect(Object.keys(c.agent!.old.permission!)).toEqual(['r?ad']);
  });
});
