import { AGENT } from '../agents/opencodeUnattended';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DREAM_PROTECTED, isProtectedPath } from '../../shared/dreams';
import { decide, rulesIn, type Rules } from '../test-helpers/opencodeRules';
import { dreamArgs, dreamEnv, otherModels } from './opencodeDream';

const MODEL = 'zai/glm-5.3';
const WORKTREE = '/u/Shellie/dreams/2026-11-20-1/worktree';
const DATA = '/u/Shellie/dreams/2026-11-20-1/data';
const BRAIN = '/u/Shellie/dreams/2026-11-20-1/brain';

const config = (
  o: {
    worktree?: string;
    dataDir?: string;
    brainWorktree?: string;
    readOnlyWorktree?: boolean;
    plainFolder?: boolean;
    brainPagesOnly?: boolean;
  } = {},
) => {
  const content = dreamEnv(
    {},
    { model: MODEL, worktree: WORKTREE, dataDir: DATA, ...o },
  ).OPENCODE_CONFIG_CONTENT;
  return {
    ...(JSON.parse(content) as {
      model: string;
      small_model: string;
      default_agent: string;
      agent: Record<
        string,
        { model?: string; disable?: boolean; permission?: Rules }
      >;
      mcp: unknown;
    }),
    permission: rulesIn(content) as Rules,
  };
};

describe('dreamArgs', () => {
  it('runs with json events, the dream title and the chosen model', () =>
    expect(dreamArgs(MODEL, 'propose', 'p-1')).toEqual([
      'run',
      '--format',
      'json',
      '--agent',
      AGENT,
      '--title',
      'Shellie dream p-1: propose',
      '-m',
      MODEL,
    ]));
  it('refuses a model that is not a valid provider/model', () => {
    expect(() => dreamArgs('glm-5.3', 'check', 'p-1')).toThrow();
    expect(() => dreamArgs('a/b" & calc', 'test', 'p-1')).toThrow();
  });
  it.each(['', 'p 1', 'p1" & calc', 'a:b'])(
    'refuses %j as a project id',
    (project) => {
      expect(() => dreamArgs(MODEL, 'test', project)).toThrow();
    },
  );
});

describe('dreamEnv', () => {
  it('keeps the base env and replaces an inherited inline config', () => {
    const env = dreamEnv(
      { A: '1', OPENCODE_CONFIG_CONTENT: '{"permission":{"bash":"allow"}}' },
      { model: MODEL, worktree: WORKTREE, dataDir: DATA },
    );
    expect(env.A).toBe('1');
    expect(rulesIn(env.OPENCODE_CONFIG_CONTENT).bash).toBe('deny');
  });

  it('never lets a dream session be shared (OpenCode 1.19.3 config key `share`)', () => {
    expect((config() as unknown as { share: string }).share).toBe('disabled');
  });

  it('pins every model key to the chosen model and the agent to its own', () => {
    const c = config();
    expect(c.model).toBe(MODEL);
    expect(c.small_model).toBe(MODEL);
    expect(c.default_agent).toBe(AGENT);
    for (const name of [
      'build',
      'plan',
      'general',
      'explore',
      'title',
      'summary',
      'compaction',
      AGENT,
    ])
      expect(c.agent[name].model).toBe(MODEL);
    // Nothing is open for another agent.
    expect(
      JSON.parse(
        dreamEnv({}, { model: MODEL, worktree: WORKTREE, dataDir: DATA })
          .OPENCODE_CONFIG_CONTENT,
      ).permission,
    ).toEqual({ '*': 'deny' });
  });

  it('switches off subagents, title generation and MCP servers', () => {
    const c = config();
    expect(c.agent.general.disable).toBe(true);
    expect(c.agent.explore.disable).toBe(true);
    expect(c.agent.title.disable).toBe(true);
    expect(c.permission.task).toBe('deny');
    expect(c.mcp).toEqual({});
  });

  it('switches off what a run without a person never needs, and closes git’s own files in every run', () => {
    for (const readOnlyWorktree of [false, true]) {
      const c = JSON.parse(
        dreamEnv(
          {},
          { model: MODEL, worktree: WORKTREE, dataDir: DATA, readOnlyWorktree },
        ).OPENCODE_CONFIG_CONTENT,
      );
      expect(c).toMatchObject({
        snapshot: false,
        lsp: false,
        formatter: false,
      });
      for (const p of ['.git', '.GIT', 'a/.Git/config', '../data/.gIt/config'])
        expect(decide(c.permission, 'edit', p), p).toBe('deny');
    }
  });

  it('denies shell, web and every tool it does not name', () => {
    const { permission } = config();
    for (const tool of ['bash', 'webfetch', 'websearch', 'task'])
      expect(permission[tool]).toBe('deny');
    expect(Object.keys(permission)[0]).toBe('*');
    expect(permission['*']).toBe('deny');
    expect(decide(permission, 'github_create_issue', '*')).toBe('deny');
    expect(decide(permission, 'bash', 'ls')).toBe('deny');
    for (const tool of ['read', 'glob', 'grep', 'list'])
      expect(decide(permission, tool, 'src/a.ts')).toBe('allow');
  });

  it('switches off project config and blanks the inherited extra config and permission', () => {
    const env = dreamEnv(
      {
        A: '1',
        OPENCODE_PERMISSION: '{"bash":"allow"}',
        OPENCODE_CONFIG: '/x/opencode.json',
      },
      { model: MODEL, worktree: WORKTREE, dataDir: DATA },
    );
    expect(env.A).toBe('1');
    expect(env.OPENCODE_DISABLE_PROJECT_CONFIG).toBe('1');
    // Empty, not left out: the spawn helpers spread process.env first, and OpenCode 1.19.3 reads these two only for
    // truthiness, so empty is unset.
    expect(env.OPENCODE_PERMISSION).toBe('');
    expect(env.OPENCODE_CONFIG).toBe('');
  });

  it("points OPENCODE_CONFIG_DIR at the user's real global config folder, as OpenCode computes it, never empty", () => {
    const opts = { model: MODEL, worktree: WORKTREE, dataDir: DATA };
    expect(
      dreamEnv(
        { OPENCODE_CONFIG_DIR: '/x/cfg', XDG_CONFIG_HOME: '/x/xdg' },
        opts,
      ).OPENCODE_CONFIG_DIR,
    ).toBe(path.join('/x/xdg', 'opencode'));
    // An empty XDG_CONFIG_HOME is unset to OpenCode (`||`).
    expect(
      dreamEnv({ OPENCODE_CONFIG_DIR: '', XDG_CONFIG_HOME: '' }, opts)
        .OPENCODE_CONFIG_DIR,
    ).toBe(path.join(os.homedir(), '.config', 'opencode'));
  });

  it('sets PWD to the worktree: `opencode run` takes its folder from PWD before the process folder', () =>
    expect(
      dreamEnv(
        { PWD: '/' },
        { model: MODEL, worktree: WORKTREE, dataDir: DATA },
      ).PWD,
    ).toBe(WORKTREE));

  // Making a symlink needs extra rights on Windows.
  it.skipIf(process.platform === 'win32')(
    'resolves a worktree reached through a symlink to its real path, for PWD and the edit patterns',
    () => {
      const real = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'dream-')),
      );
      fs.mkdirSync(path.join(real, 'worktree'));
      fs.mkdirSync(path.join(real, 'data'));
      const link = `${real}-link`;
      fs.symlinkSync(real, link);
      try {
        const env = dreamEnv(
          {},
          {
            model: MODEL,
            worktree: path.join(link, 'worktree'),
            dataDir: path.join(link, 'data'),
          },
        );
        expect(env.PWD).toBe(path.join(real, 'worktree'));
        const permission = rulesIn(env.OPENCODE_CONFIG_CONTENT);
        expect(permission.edit).toHaveProperty(['../data/**'], 'allow');
        expect(permission.external_directory).toHaveProperty(
          [`${path.join(real, 'data')}/**`],
          'allow',
        );
      } finally {
        fs.rmSync(link);
        fs.rmSync(real, { recursive: true });
      }
    },
  );

  it('lets edits through in the worktree and the data folder only (edit paths are relative to the worktree)', () => {
    const { permission } = config();
    const edit = permission.edit as Rules;
    expect(Object.entries(edit)[0]).toEqual(['*', 'deny']);
    expect(decide(permission, 'edit', 'README.md')).toBe('allow');
    expect(decide(permission, 'edit', '.apm/skills/x/SKILL.md')).toBe('allow');
    expect(decide(permission, 'edit', '../data/report.md')).toBe('allow');
    expect(decide(permission, 'edit', '../data/sub/notes.md')).toBe('allow');
    expect(decide(permission, 'edit', '../other/x.md')).toBe('deny');
    expect(decide(permission, 'edit', '../../../../etc/hosts')).toBe('deny');
    expect(decide(permission, 'edit', 'D:/elsewhere/x.md')).toBe('deny');
    expect(decide(permission, 'edit', '//server/share/x.md')).toBe('deny');
  });

  it("never lets an edit write OpenCode's own config, at the root or deeper, in the worktree or the data folder", () => {
    const { permission } = config();
    for (const p of [
      'opencode.json',
      'opencode.jsonc',
      '.opencode/opencode.json',
      '.opencode/plugin/x.ts',
      '.opencode/agent/build.md',
      'packages/a/opencode.json',
      'packages/a/.opencode/plugin/x.ts',
      '../data/opencode.json',
      '../data/.opencode/plugin/x.ts',
      '.OpenCode/plugin/x.ts',
      'packages/a/OPENCODE.json',
      '../data/opencode.JSONC',
    ])
      expect(decide(permission, 'edit', p), p).toBe('deny');
    expect(decide(permission, 'edit', 'docs/opencode.json.md')).toBe('allow');
  });

  it('has few rules: each refused write puts all of them in the conversation', () => {
    expect(Object.keys(config().permission.edit as object).length).toBeLessThan(
      75,
    );
  });

  it('never lets an edit write a hook script, at any depth', () => {
    const { permission } = config();
    for (const p of [
      'hooks/pre-commit',
      '.apm/hooks/format.json',
      '.apm/hooks/scripts/run.sh',
      'packages/a/.husky/hooks/x',
    ])
      expect(decide(permission, 'edit', p), p).toBe('deny');
    expect(decide(permission, 'edit', '.apm/rules/hooks.md')).toBe('allow');
  });

  it('lets a case variant of hooks through OpenCode’s rules; the revert after the run catches it', () => {
    const { permission } = config();
    // OpenCode's patterns match with case (as its wildcard does), so `.apm/Hooks/x` is not denied by the edit rules.
    expect(decide(permission, 'edit', '.apm/Hooks/x')).toBe('allow');
    // `isProtectedPath` ignores case: `splitAllowed` counts it as outside, so it is reverted and listed on the result.
    expect(isProtectedPath('.apm/Hooks/x')).toBe(true);
  });

  it('lets a read-only run (the check) edit the data folder only, nothing in the worktree', () => {
    const { permission } = config({ readOnlyWorktree: true });
    for (const p of [
      'README.md',
      '.apm/skills/x/SKILL.md',
      'a/b/c.md',
      '../other/x.md',
      'D:/elsewhere/x.md',
      '//server/share/x.md',
      '../data/opencode.json',
    ])
      expect(decide(permission, 'edit', p), p).toBe('deny');
    expect(decide(permission, 'edit', '../data/report.json')).toBe('allow');
    expect(decide(permission, 'edit', '../data/sub/notes.md')).toBe('allow');
    expect(decide(permission, 'read', 'src/a.ts')).toBe('allow');
    expect(
      decide(permission, 'external_directory', `${DATA}/report.json`),
    ).toBe('allow');
  });

  it('the permission lets the dream edit brain wiki pages only', () => {
    const c = config({ brainWorktree: BRAIN });
    const { permission } = c;
    const edit = permission.edit as Rules;
    expect(edit['../brain/wiki/**']).toBe('allow');
    const keys = Object.keys(edit);
    expect(keys.indexOf('../brain/wiki/**')).toBeGreaterThan(
      keys.indexOf('../**'),
    );
    expect(keys.indexOf('../brain/wiki/**')).toBeLessThan(
      keys.indexOf('hooks'),
    );
    expect(edit).not.toHaveProperty(['../brain/**']);
    for (const p of [
      '../brain/wiki/x.md',
      '../brain/wiki/decisions/decision-a.md',
      'README.md',
      // A repository's own are what a dream may propose.
      'CLAUDE.md',
      'web/AGENTS.md',
      '../data/report.md',
    ])
      expect(decide(permission, 'edit', p), p).toBe('allow');
    for (const p of [
      '../brain/index.md',
      '../brain/log.md',
      '../brain/SCHEMA.md',
      '../brain/book.json',
      '../brain/sources/y.md',
      '../brain/brain/conflicts.json',
      '../brain/.claude/skills/x.md',
      '../brain/wiki/opencode.json',
      '../brain/wiki/.opencode/plugin/x.ts',
      '../brain/wiki/hooks/x',
      '../brain/wiki/CLAUDE.md',
      '../brain/wiki/a/AGENTS.md',
      '../brainy/wiki/x.md',
    ])
      expect(decide(permission, 'edit', p), p).toBe('deny');
    expect(decide(permission, 'external_directory', `${BRAIN}/SCHEMA.md`)).toBe(
      'allow',
    );
    expect(decide(permission, 'external_directory', `${BRAIN}/wiki/*`)).toBe(
      'allow',
    );
    expect(decide(permission, 'read', '../brain/index.md')).toBe('allow');
  });

  it('the check run may not edit the brain', () => {
    const c = config({ brainWorktree: BRAIN, readOnlyWorktree: true });
    const { permission } = c;
    expect(Object.keys(permission.edit as Rules)).not.toContain(
      '../brain/wiki/**',
    );
    for (const p of ['../brain/wiki/x.md', '../brain/index.md'])
      expect(decide(permission, 'edit', p), p).toBe('deny');
    expect(decide(permission, 'edit', '../data/report.json')).toBe('allow');
    expect(decide(permission, 'external_directory', `${BRAIN}/wiki/x.md`)).toBe(
      'allow',
    );
  });

  it('an ask on a brain proposal may edit brain pages and the data folder only', () => {
    const c = config({ brainWorktree: BRAIN, brainPagesOnly: true });
    const { permission } = c;
    for (const p of ['../brain/wiki/x.md', '../data/adjust.json'])
      expect(decide(permission, 'edit', p), p).toBe('allow');
    for (const p of ['README.md', '.apm/rules/a.md', '../brain/index.md'])
      expect(decide(permission, 'edit', p), p).toBe('deny');
    expect(decide(permission, 'read', 'src/a.ts')).toBe('allow');
  });

  it('an ask in the brain’s own worktree may edit its wiki pages and the data folder only', () => {
    const { permission } = config({ worktree: BRAIN, brainPagesOnly: true });
    const edit = permission.edit as Rules;
    expect(
      Object.entries(edit)
        .filter(([, v]) => v === 'allow')
        .map(([k]) => k)
        .sort(),
    ).toEqual(['../data/**', 'wiki/**']);
    for (const p of ['wiki/x.md', 'wiki/decisions/a.md', '../data/adjust.json'])
      expect(decide(permission, 'edit', p), p).toBe('allow');
    for (const p of [
      'index.md',
      'log.md',
      'sources/y.md',
      'brain/conflicts.json',
      'book.json',
      'wiki/opencode.json',
      'wiki/hooks/x',
      'wiki/CLAUDE.md',
      'wiki/a/AGENTS.md',
      '../worktree/README.md',
    ])
      expect(decide(permission, 'edit', p), p).toBe('deny');
  });

  it('opens no brain without a brain worktree', () => {
    const { permission } = config();
    expect(decide(permission, 'external_directory', `${BRAIN}/wiki/x.md`)).toBe(
      'deny',
    );
    expect(decide(permission, 'edit', '../brain/wiki/x.md')).toBe('deny');
  });

  it('refuses a brain worktree that is, holds or sits inside the worktree or the data folder', () => {
    for (const b of [WORKTREE, `${WORKTREE}/brain`, DATA, `${DATA}/brain`])
      expect(() => config({ brainWorktree: b }), b).toThrow();
    expect(() => config({ brainWorktree: '/u/Shellie/dreams' })).toThrow();
  });

  it('opens only the data folder outside the worktree', () => {
    const { permission } = config();
    const ext = permission.external_directory as Rules;
    expect(Object.entries(ext)[0]).toEqual(['*', 'deny']);
    expect(decide(permission, 'external_directory', `${DATA}/*`)).toBe('allow');
    expect(decide(permission, 'external_directory', `${DATA}/sub/*`)).toBe(
      'allow',
    );
    expect(
      decide(permission, 'external_directory', '/u/Shellie/dreams/*'),
    ).toBe('deny');
    expect(decide(permission, 'external_directory', '/etc/*')).toBe('deny');
  });

  it('writes Windows paths with forward slashes', () => {
    const { permission } = config({
      worktree: 'C:\\Users\\me\\AppData\\Shellie\\dreams\\d1\\worktree',
      dataDir: 'C:\\Users\\me\\AppData\\Shellie\\dreams\\d1\\data',
    });
    expect(permission.edit).toHaveProperty(['../data/**'], 'allow');
    expect(permission.external_directory).toHaveProperty(
      ['C:/Users/me/AppData/Shellie/dreams/d1/data/**'],
      'allow',
    );
  });

  it('a plain folder, not a git one: the data folder is allowed by its path from the disk root too', () => {
    const mac = config({
      worktree: '/u/Shellie/bots/c1/work',
      dataDir: '/u/Shellie/bots/c1/out',
      readOnlyWorktree: true,
      plainFolder: true,
    }).permission;
    // What OpenCode asked about on 2026-12-06: the path without its leading slash.
    expect(decide(mac, 'edit', 'u/Shellie/bots/c1/out/report.json')).toBe(
      'allow',
    );
    expect(decide(mac, 'edit', 'u/Shellie/bots/c1/work/item.md')).toBe('deny');
    expect(decide(mac, 'edit', 'u/Shellie/bots/c1/outside.json')).toBe('deny');
    const win = config({
      worktree: 'C:\\Users\\me\\AppData\\Shellie\\bots\\c1\\work',
      dataDir: 'C:\\Users\\me\\AppData\\Shellie\\bots\\c1\\out',
      readOnlyWorktree: true,
      plainFolder: true,
    }).permission;
    // On the run's drive without the drive, on another drive with it.
    for (const form of [
      'Users/me/AppData/Shellie/bots/c1/out/**',
      'C:/Users/me/AppData/Shellie/bots/c1/out/**',
    ])
      expect(win.edit).toHaveProperty([form], 'allow');
    // A git worktree (a dream's check run) gets no such rule.
    const dream = config({ readOnlyWorktree: true }).permission.edit as Record<
      string,
      string
    >;
    expect(Object.values(dream).filter((v) => v === 'allow')).toHaveLength(1);
  });

  it('refuses a data folder that is, holds or sits inside the worktree', () => {
    expect(() => config({ dataDir: WORKTREE })).toThrow();
    expect(() => config({ dataDir: `${WORKTREE}/report` })).toThrow();
    expect(() => config({ dataDir: '/u/Shellie/dreams' })).toThrow();
  });

  it('refuses a model that is not a valid provider/model', () =>
    expect(() =>
      dreamEnv({}, { model: 'glm', worktree: WORKTREE, dataDir: DATA }),
    ).toThrow());
});

describe('otherModels', () => {
  it('is empty when only the chosen model answered', () =>
    expect(otherModels([MODEL, MODEL], MODEL)).toEqual([]));
  it('names the other models that answered, once each', () =>
    expect(
      otherModels([MODEL, 'opencode/big-pickle', 'opencode/big-pickle'], MODEL),
    ).toEqual(['opencode/big-pickle']));
  it('is not a pass when nobody answered', () =>
    expect(otherModels([], MODEL)).toEqual(['(none)']));
});

describe('isProtectedPath', () => {
  it("names OpenCode's config files and folder at any depth, in any case", () => {
    expect(DREAM_PROTECTED).toEqual([
      'opencode.json',
      'opencode.jsonc',
      '.opencode',
      'hooks',
      '.husky',
    ]);
    for (const p of [
      'opencode.json',
      'opencode.jsonc',
      '.opencode',
      '.opencode/plugin/x.ts',
      'a/b/.opencode/agent/x.md',
      'a/opencode.json',
      'OpenCode.JSON',
      '.OpenCode/plugin/x.ts',
      'a\\.opencode\\x.ts',
      'hooks/pre-commit',
      '.apm/hooks/format.json',
      '.apm/Hooks/run.sh',
      '.husky/pre-commit',
      'a/.Husky/x',
      '.claude/settings.json',
      'a/.Claude/Settings.local.JSON',
    ])
      expect(isProtectedPath(p), p).toBe(true);
    for (const p of [
      'README.md',
      '.apm/skills/x/SKILL.md',
      'docs/opencode.json.md',
      '.claude/skills/x/SKILL.md',
      '.claude/skills/settings.json',
      'settings.json',
      'opencode',
      '.apm/rules/hooks.md',
      'src/use-hooks/x.ts',
    ])
      expect(isProtectedPath(p), p).toBe(false);
  });
});
