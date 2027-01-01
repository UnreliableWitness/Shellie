import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rulePaths } from '../agents/claudeOutput';
import { testPlatform } from '../test-helpers/shell';
import {
  claudeDreamArgs,
  claudeDreamSettings,
  closedInDream,
  placeStaged,
  stagedNote,
  type DreamFolders,
} from './claudeDream';
import { dreamCall, DreamFailed, type DreamCallDeps } from './dreamRun';

let root: string;
let o: DreamFolders;
const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const staged = (rel: string) => path.join(o.dataDir, 'for-dot-claude', rel);
const inTree = (rel: string) => path.join(o.worktree, rel);

beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(tmpdir(), 'claude-dream-')),
  );
  o = { worktree: path.join(root, 'wt'), dataDir: path.join(root, 'data') };
  fs.mkdirSync(o.worktree);
  fs.mkdirSync(o.dataDir);
});
afterEach(() =>
  fs.rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  }),
);

const edits = (f: DreamFolders) =>
  claudeDreamSettings(f).permissions.allow.filter((r) => r.startsWith('Edit('));
const rule = (folder: string, sub = '') =>
  rulePaths(folder).map((f) => `Edit(${f}${sub}/**)`);

describe('the rules of a Claude Code dream', () => {
  it('lets a dream write its repo, its data and the pages of the brain, and nothing else', () => {
    const brainWorktree = path.join(root, 'brain');
    expect(edits({ ...o, brainWorktree }).sort()).toEqual(
      [
        ...rule(o.dataDir),
        ...rule(o.worktree),
        ...rule(brainWorktree, '/wiki'),
      ].sort(),
    );
  });

  it('lets the check write only its data', () => {
    expect(
      edits({
        ...o,
        readOnlyWorktree: true,
        brainWorktree: path.join(root, 'brain'),
      }),
    ).toEqual(rule(o.dataDir));
  });

  it('lets an ask about a brain page write only the pages', () => {
    expect(edits({ ...o, brainPagesOnly: true }).sort()).toEqual(
      [...rule(o.dataDir), ...rule(o.worktree, '/wiki')].sort(),
    );
  });

  it('refuses git, hooks and the agents’ own settings at any depth, in every folder', () => {
    const { deny } = claudeDreamSettings(o).permissions;
    for (const folder of [o.worktree, o.dataDir])
      for (const f of rulePaths(folder))
        for (const at of [
          ...['.git', 'hooks', '.husky', '.opencode'].flatMap((n) => [
            n,
            `${n}/**`,
          ]),
          '.claude/settings*.json',
        ])
          expect(deny).toContain(`Edit(${f}/**/${at})`);
  });

  it('closes git’s own files to reading, in the brain too', () => {
    const { deny } = claudeDreamSettings({
      ...o,
      brainWorktree: path.join(root, 'brain'),
    }).permissions;
    for (const folder of [o.worktree, o.dataDir, path.join(root, 'brain')])
      for (const f of rulePaths(folder)) {
        expect(deny).toContain(`Read(${f}/**/.git)`);
        expect(deny).toContain(`Read(${f}/**/.git/**)`);
      }
  });

  it('closes what an agent takes as instructions in the pages of the brain, and not in the repo', () => {
    const brainWorktree = path.join(root, 'brain');
    const closed = (f: DreamFolders) =>
      claudeDreamSettings(f).permissions.deny.filter((r) =>
        r.includes('/CLAUDE.md'),
      );
    const inWiki = (folder: string) =>
      rulePaths(folder).map((f) => `Edit(${f}/wiki/**/CLAUDE.md)`);
    expect(closed(o)).toEqual([]);
    expect(closed({ ...o, brainWorktree })).toEqual(inWiki(brainWorktree));
    expect(closed({ ...o, brainPagesOnly: true })).toEqual(inWiki(o.worktree));
  });

  it('gives no shell, no web and no sub-agent, and refuses instead of asking', () => {
    const args = claudeDreamArgs('sonnet', '/s.json', o);
    expect(args[args.indexOf('--tools') + 1]).toBe('Read,Glob,Grep,Write,Edit');
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    expect(args).toEqual(
      expect.arrayContaining(['--strict-mcp-config', '--setting-sources=']),
    );
  });
});

describe('files for a .claude folder', () => {
  it('are put in their place, over the file that was there, and leave the data folder', async () => {
    put(inTree('.claude/rules/a.md'), 'old');
    put(staged('dot-claude/rules/a.md'), 'new');
    put(staged('web/dot-claude/skills/x/SKILL.md'), 'skill');
    await placeStaged(o);
    expect(fs.readFileSync(inTree('.claude/rules/a.md'), 'utf8')).toBe('new');
    expect(
      fs.readFileSync(inTree('web/.claude/skills/x/SKILL.md'), 'utf8'),
    ).toBe('skill');
    expect(fs.readdirSync(o.dataDir)).toEqual([]);
  });

  it.each([
    ['settings', 'dot-claude/settings.json'],
    ['local settings', 'dot-claude/settings.local.json'],
    ['a hook', 'dot-claude/hooks/run.sh'],
    ['a file outside a .claude folder', 'src/a.ts'],
    ['git’s own', '.git/dot-claude/config'],
  ])('leaves out %s', async (_what, rel) => {
    put(staged(rel), 'x');
    await placeStaged(o);
    expect(fs.readdirSync(o.worktree)).toEqual([]);
  });

  it('leaves out what the repository closes, and says so to Claude Code', async () => {
    put(
      inTree('.claude/settings.json'),
      '{"permissions":{"deny":["Edit(/.claude/rules/**)"]}}',
    );
    const closed = (await closedInDream(o))!;
    put(staged('dot-claude/rules/a.md'), 'x');
    put(staged('dot-claude/b.md'), 'x');
    await placeStaged(o, closed);
    expect(fs.existsSync(inTree('.claude/rules/a.md'))).toBe(false);
    expect(fs.existsSync(inTree('.claude/b.md'))).toBe(true);
    expect(claudeDreamSettings(o, closed).permissions.deny).toContain(
      `Edit(${rulePaths(o.worktree)[0]}/.claude/rules/**)`,
    );
  });

  it('never follows a link out of the worktree', async () => {
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, inTree('.claude'), 'junction');
    put(staged('dot-claude/a.md'), 'x');
    await placeStaged(o);
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it('are not asked for, nor placed, in a run that may not change the repo', async () => {
    const check = { ...o, readOnlyWorktree: true };
    expect(stagedNote(check)).toBe('');
    expect(stagedNote(o)).toContain('dot-claude');
    put(staged('dot-claude/a.md'), 'x');
    await placeStaged(check);
    expect(fs.readdirSync(o.worktree)).toEqual([]);
  });
});

describe('dreamCall on Claude Code', () => {
  const message = (model: string) =>
    JSON.stringify({
      type: 'assistant',
      message: {
        id: 'm1',
        model,
        usage: { input_tokens: 10, output_tokens: 5 },
      },
    });
  const result = (model: string, is_error = false) =>
    JSON.stringify({
      type: 'result',
      subtype: is_error ? 'error_during_execution' : 'success',
      is_error,
      result: 'secret session text',
      modelUsage: {
        [model]: {
          inputTokens: 20,
          outputTokens: 10,
          cacheReadInputTokens: 300,
        },
      },
    });

  const call = (
    lines: string[],
    act: () => void = () => undefined,
  ): {
    done: Promise<string[]>;
    onUsed: ReturnType<typeof vi.fn>;
    run: ReturnType<typeof vi.fn>;
  } => {
    const onUsed = vi.fn();
    const run = vi.fn(
      async (_cmd: unknown, p: { onLine?: (l: string) => void }) => {
        act();
        for (const l of lines) p.onLine?.(l);
        return lines.join('\n');
      },
    );
    const done = dreamCall(
      {
        platform: testPlatform(),
        run: run as unknown as DreamCallDeps['run'],
        sessionModels: () => {
          throw new Error('OpenCode is not asked');
        },
        onUsed,
      },
      {
        ...o,
        model: 'claude-code:sonnet',
        what: 'propose',
        project: 'p1',
        prompt: 'the prompt',
        timeoutMs: 1000,
        signal: new AbortController().signal,
      },
    );
    return { done, onUsed, run };
  };

  it('writes the rules where the run cannot, says what it used as it goes, and places what was left', async () => {
    // Of a run before this one.
    put(staged('dot-claude/stale.md'), 'stale');
    const { done, onUsed, run } = call(
      [message('claude-sonnet-5-5'), result('claude-sonnet-5-5')],
      () => put(staged('dot-claude/rules/a.md'), 'new'),
    );
    expect(await done).toEqual([]);
    expect(
      JSON.parse(fs.readFileSync(path.join(root, 'claude-dream.json'), 'utf8')),
    ).toEqual(claudeDreamSettings(o));
    const input = (run.mock.calls[0] as [unknown, { input: string }])[1].input;
    expect(input.startsWith('the prompt')).toBe(true);
    expect(
      onUsed.mock.calls.map((c) => [c[0], c[1].tokens, c[1].newTokens, c[2]]),
    ).toEqual([
      ['p1', 15, 15, false],
      ['p1', 330, 30, true],
    ]);
    expect(fs.readdirSync(inTree('.claude'))).toEqual(['rules']);
  });

  it('names a model of another family that answered', async () => {
    expect(await call([result('claude-haiku-5-5')]).done).toEqual([
      'claude-haiku-5-5',
    ]);
  });

  it('fails in a fixed phrase, places nothing, and still says what it used', async () => {
    const { done, onUsed } = call([result('claude-sonnet-5-5', true)], () =>
      put(staged('dot-claude/rules/a.md'), 'new'),
    );
    await expect(done).rejects.toEqual(new DreamFailed('Claude Code stopped'));
    expect(onUsed.mock.lastCall?.[2]).toBe(true);
    expect(fs.readdirSync(o.worktree)).toEqual([]);
  });
});
