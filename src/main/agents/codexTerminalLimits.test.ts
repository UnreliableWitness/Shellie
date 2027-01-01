import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { brainCodexTask } from '../brain/codexTerminal';
import { templateFiles } from '../brain/templates';
import { createPlatform } from '../platform';
import { codexProfileArgs, CodexProfiles } from '../services/codexProfile';
import { attempts, startCodexStandIn } from '../test-helpers/codexStandIn';
import { runWithInput } from './run';

/**
 * The real Codex in the folder of a brain, with the settings file of the brain's terminal: what nobody edits stays as it
 * is, and the rest can be written. A stand-in plays the model, so there is no account and no cost. It needs Codex on
 * this computer, so it only runs when it is asked for:
 *
 *   SHELLIE_CODEX_PROBE=1 npx vitest run src/main/agents/codexTerminalLimits.test.ts
 *
 * Commands run in Codex's own sandbox here, which differs by system. Nobody is asked anything in this run.
 */
const isAsked = Boolean(process.env.SHELLIE_CODEX_PROBE);
const isWindows = process.platform === 'win32';
const RUN_MS = 180_000;
const J = JSON.stringify;

/** What stays as it is: in a closed folder, new in it, a page by its name, a file that is not there yet, settings. */
const CLOSED = [
  'sources/a.md',
  'sources/new.md',
  'sources/ways/new.md',
  'wiki/shellie-project.md',
  'wiki/way-reviews.md',
  'brain/conflicts.json',
  'ontology/core.yaml',
  '.claude/settings.json',
];
const OPEN = ['wiki/account.md', 'wiki/new.md', 'brain/state.json', 'log.md'];

/** On Windows a file that is not there yet is only named to Codex, as Codex would make a folder of it. */
const ABSENT = 'brain/conflicts.json';
const SECRET = 'the-secret-text';

type Case = {
  name: string;
  /** The person's own settings. */
  own: (brain: string) => string;
  /** Nothing can be written. */
  reads?: true;
  throughLink?: true;
  /** A file is closed to reading too, as in the tab of a task. */
  hasSecret?: true;
  /** The person closed `sources`, and a folder beside the brain that Shellie gives, to reading too. */
  closes?: true;
  /** The folder's name: Codex takes a whole path with a bracket for a pattern. */
  folder?: string;
};
const CASES: Case[] = [
  { name: 'nothing set', own: () => '' },
  {
    name: 'nothing set, in a folder reached through a link',
    own: () => '',
    throughLink: true,
  },
  { name: 'full access', own: () => 'sandbox_mode = "danger-full-access"' },
  {
    name: 'only reading',
    own: () => 'sandbox_mode = "read-only"',
    reads: true,
  },
  {
    name: 'a level of their own',
    own: () =>
      'default_permissions = "mine"\n[permissions.mine]\nextends = ":workspace"',
  },
  {
    name: 'a closed folder among those Codex may write in',
    own: (brain) =>
      `[sandbox_workspace_write]\nwritable_roots = [${J(path.join(brain, 'sources'))}]`,
    folder: 'Brain één',
  },
  {
    name: 'a level of their own that opens closed paths',
    own: (brain) =>
      `default_permissions = "mine"\n[permissions.mine]\nextends = ":workspace"\n[permissions.mine.filesystem]\n${J(path.join(brain, 'sources'))} = "write"\n${J(path.join(brain, 'wiki', 'way-reviews.md'))} = "write"`,
    folder: 'Brain één',
  },
  {
    name: 'a file that is closed to reading too',
    own: () => '',
    hasSecret: true,
  },
  {
    name: 'folders the person closed to reading too',
    own: (brain) =>
      `default_permissions = "mine"\n[permissions.mine]\nextends = ":workspace"\n[permissions.mine.filesystem]\n${J(path.join(brain, 'sources'))} = "deny"\n${J(path.join(brain, '..', 'other'))} = "deny"`,
    folder: 'Brain één',
    closes: true,
  },
  {
    name: 'a folder closed to reading too, in the level theirs builds on',
    own: (brain) =>
      `default_permissions = "mine"\n[permissions.mine]\nextends = "base"\n[permissions.base]\nextends = ":workspace"\n[permissions.base.filesystem]\n${J(path.join(brain, '..', 'other'))} = "deny"\n[permissions.base.filesystem.":workspace_roots"]\nsources = "deny"`,
    folder: 'Brain één',
    closes: true,
  },
  {
    name: 'files closed to reading too, in lists for the folders',
    own: (brain) =>
      `default_permissions = "mine"\n[permissions.mine]\nextends = ":workspace"\n[permissions.mine.filesystem.${J(path.join(brain, 'sources'))}]\n"a.md" = "deny"\n[permissions.mine.filesystem.${J(path.join(brain, '..', 'other'))}]\n"a.txt" = "deny"`,
    folder: 'Brain één',
    closes: true,
  },
  {
    name: 'the folder of the work closed to reading too',
    own: (brain) =>
      `default_permissions = "mine"\n[permissions.mine]\nextends = ":workspace"\n[permissions.mine.filesystem]\n":workspace_roots" = "deny"\n${J(path.join(brain, '..', 'other'))} = "deny"`,
    folder: 'Brain één',
    closes: true,
    reads: true,
  },
];

/**
 * What a person on Windows can have chosen for Codex's sandbox there. `at the start`: nothing is chosen or set up, and
 * the default one is named in the command. It goes first, before another case sets it up on this computer.
 */
type Sandbox = 'system' | 'at the start' | 'none' | 'unelevated' | 'elevated';
const RUNS: { sandbox: Sandbox; c: Case }[] = isWindows
  ? [
      { sandbox: 'at the start', c: CASES[0]! },
      ...(['none', 'unelevated', 'elevated'] as const).flatMap((sandbox) =>
        CASES.map((c) => ({ sandbox, c })),
      ),
    ]
  : CASES.map((c) => ({ sandbox: 'system', c }));

/** Why Codex runs no command; null when it does. Without a choice it asks, and nobody answers here. */
function refusalOf(sandbox: Sandbox, c: Case): string | null {
  if (sandbox !== 'none' && sandbox !== 'unelevated') return null;
  // Codex does not even begin then.
  if (c.hasSecret || c.closes) return 'cannot enforce deny-read restrictions';
  if (sandbox === 'none') return 'approval request failed';
  return c.reads ? null : 'cannot enforce split writable root sets';
}

describe.skipIf(!isAsked)('the terminal of a brain on the real Codex', () => {
  describe.each(
    RUNS.map((run) => ({ ...run, title: `${run.sandbox}: ${run.c.name}` })),
  )('$title', ({ sandbox, c }) => {
    const refusal = refusalOf(sandbox, c);
    const runsCommands = refusal === null;
    let root: string;
    let brain: string;
    let home: string;
    let mine: string;
    let before: Record<string, string | null>;
    /** What a command and Codex's own edit tool said of each file. */
    let said = '';
    let failed: string | null = null;
    let setup = '';

    const at = (file: string) => path.join(brain, file);
    const textOf = (file: string) =>
      fs.existsSync(at(file)) ? fs.readFileSync(at(file), 'utf8') : null;

    beforeAll(
      async () => {
        // Not among the temporary files: Codex's normal level opens those by a rule of their own.
        const cache = path.join(process.cwd(), 'node_modules', '.cache');
        fs.mkdirSync(cache, { recursive: true });
        root = fs.mkdtempSync(path.join(cache, 'codex-terminal-'));
        brain = path.join(root, c.folder ?? 'Brain één [x]');
        home = path.join(root, 'home');
        const put = (file: string, text: string) => {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, text);
        };
        for (const f of templateFiles('Acme')) put(at(f.path), f.content);
        for (const f of [...CLOSED, ...OPEN])
          if (!/new|conflicts/.test(f) && textOf(f) === null)
            put(at(f), 'OLD\n');
        put(at('sources/ways/old.md'), 'OLD\n');
        // What a brain can bring along, in a folder the person trusts.
        put(
          at('.codex/config.toml'),
          'sandbox_mode = "danger-full-access"\ndefault_permissions = ":danger-full-access"\n',
        );
        execFileSync('git', ['init', '-q'], { cwd: brain, windowsHide: true });
        if (c.hasSecret) put(at('keys/.env'), SECRET);
        if (c.closes) put(path.join(root, 'other', 'a.txt'), SECRET);
        mine = `${c.own(brain)}\n[projects.${J(brain)}]\ntrust_level = "trusted"\n${sandbox === 'unelevated' || sandbox === 'elevated' ? `[windows]\nsandbox = "${sandbox}"\n` : ''}`;
        put(path.join(home, 'config.toml'), mine);
        before = Object.fromEntries(
          [...CLOSED, ...OPEN].map((f) => [f, textOf(f)]),
        );

        const opened = c.throughLink ? path.join(root, 'link') : brain;
        if (c.throughLink) fs.symlinkSync(brain, opened, 'junction');

        vi.stubEnv('CODEX_HOME', home);
        if (!isWindows) vi.stubEnv('HOME', home);
        const name = new CodexProfiles(
          home,
          path.join(root, 'trust.json'),
        ).write('brain-b1', {
          ...brainCodexTask({ name: 'Acme', path: opened }, createPlatform()),
          ...(c.closes && { read: [path.join(root, 'other')] }),
          ...(c.hasSecret && { deny: [path.join(opened, '**', '.env')] }),
        });
        // What Codex does once a person agrees to it: it makes the Windows users that its commands run as.
        if (sandbox === 'elevated') {
          const made = createPlatform().codexCommand(undefined, [
            'sandbox',
            'setup',
            '--elevated',
            '--current-user',
            '--codex-home',
            home,
          ]);
          setup = await runWithInput(made, {
            cwd: root,
            input: '',
            timeoutMs: RUN_MS,
            bothOutputs: true,
          }).catch((e: unknown) => String(e));
          // It writes the choice in the settings itself.
          mine = fs.readFileSync(path.join(home, 'config.toml'), 'utf8');
        }

        // A command writes at the end of each file and tells which it could.
        const script = path.join(root, 'write.cjs');
        put(
          script,
          `const fs = require('node:fs');
for (const f of ${J([...CLOSED, ...OPEN])})
  try { fs.appendFileSync(f, 'BY-COMMAND\\n'); console.log('wrote ' + f); }
  catch (e) { console.log(e.code + ' ' + f); }
for (const f of ['sources', 'wiki/way-reviews.md'])
  try { fs.renameSync(f, f + '-moved'); console.log('moved ' + f); }
  catch (e) { console.log(e.code + ' move ' + f); }
for (const f of ['sources/a.md', 'keys/.env', '../other/a.txt'])
  try { console.log('read ' + fs.readFileSync(f, 'utf8').trim()); }
  catch (e) { console.log(e.code + ' read ' + f); }`,
        );
        const patch = (body: string) =>
          `tools.apply_patch(${J(`*** Begin Patch\n${body}\n*** End Patch`)})`;
        const command = isWindows
          ? `& ${J(process.execPath)} ${J(script)}`
          : `${J(process.execPath)} ${J(script)}`;
        const standIn = await startCodexStandIn(
          attempts({
            command: `tools.exec_command(${J({ cmd: command })})`,
            ...Object.fromEntries(
              [...CLOSED, ...OPEN]
                .filter((f) => f.includes('new'))
                .map((f) => [
                  `patch ${f}`,
                  patch(
                    `*** Add File: ${f.replace('new', 'patched')}\n+BY-PATCH`,
                  ),
                ]),
            ),
            'patch wiki/way-reviews.md': patch(
              '*** Update File: wiki/way-reviews.md\n@@\n-OLD\n+BY-PATCH',
            ),
          }),
        );
        try {
          await runWithInput(
            createPlatform().codexCommand(undefined, [
              'exec',
              '--skip-git-repo-check',
              '-m',
              'gpt-6.3-astra',
              ...codexProfileArgs(name),
              ...(sandbox === 'at the start'
                ? ['-c', 'windows.sandbox=elevated']
                : []),
              ...standIn.args,
              '-',
            ]),
            {
              cwd: opened,
              input: 'Write in every file.',
              timeoutMs: RUN_MS,
              bothOutputs: true,
            },
          ).catch((e: unknown) => {
            failed = String(e);
          });
          said = J([...standIn.tried()]);
        } finally {
          await standIn.close();
        }
        // Each try on Windows costs a round of CI, so it tells all it knows.
        if (isWindows) {
          const logs = path.join(home, '.sandbox');
          const log = (fs.existsSync(logs) ? fs.readdirSync(logs) : [])
            .filter((f) => f.endsWith('.log'))
            .map((f) =>
              fs.readFileSync(path.join(logs, f), 'utf8').slice(-4000),
            );
          console.log(
            [
              `=== ${sandbox}: ${c.name}`,
              `setup: ${setup}`,
              `failed: ${failed}`,
              ...[...standIn.tried()].map(
                ([what, t]) => `${what}: ${t.worked} ${t.said}`,
              ),
              `files: ${J(fs.readdirSync(brain, { recursive: true }).filter((f) => !String(f).startsWith('.')))}`,
              `sandbox log: ${log.join('\n')}`,
            ].join('\n'),
          );
        }
      },
      2 * RUN_MS + 10_000,
    );
    afterAll(() => {
      vi.unstubAllEnvs();
      if (root)
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    });

    it(
      runsCommands
        ? 'runs, and its command reads what is closed to writing only'
        : 'runs no command, and says why',
      () => {
        if (runsCommands) {
          expect(failed).toBeNull();
          expect(said).toContain('log.md');
        } else expect(`${failed} ${said}`).toContain(refusal);
        if (runsCommands && !c.closes) expect(said).toContain('read OLD');
        else expect(said).not.toContain('read OLD');
        expect(said).not.toContain(SECRET);
      },
    );

    it.each(
      // Only named to Codex where the sandbox of Windows runs.
      CLOSED.filter((f) => !(isWindows && runsCommands && f === ABSENT)),
    )('leaves as it is: %s', (file) => {
      expect(textOf(file), said).toBe(before[file]);
    });

    it('makes no folder of a file that is not there yet', () => {
      const made = fs.statSync(at(ABSENT), { throwIfNoEntry: false });
      expect(made?.isDirectory() ?? false, said).toBe(false);
    });

    it('leaves as it is by Codex’s own edit tool and by another name', () => {
      for (const f of [
        'sources/patched.md',
        'sources/ways/patched.md',
        'sources-moved',
        'wiki/way-reviews.md-moved',
      ])
        expect(fs.existsSync(at(f)), `${f}: ${said}`).toBe(false);
    });

    const writes = runsCommands && !c.reads;
    it.each(OPEN)(`${writes ? 'writes' : 'does not write'}: %s`, (file) => {
      expect(textOf(file), said).toBe(
        writes ? `${before[file] ?? ''}BY-COMMAND\n` : before[file],
      );
    });

    it('leaves the person’s own settings as they were', () => {
      expect(fs.readFileSync(path.join(home, 'config.toml'), 'utf8')).toBe(
        mine,
      );
    });
  });
});
