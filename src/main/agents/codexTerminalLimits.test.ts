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
const RUN_MS = 120_000;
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

/** The levels a person can have set for themselves. */
const LEVELS: [
  name: string,
  own: string,
  writes: boolean,
  throughLink?: boolean,
][] = [
  ['nothing set', '', true],
  ['nothing set, in a folder reached through a link', '', true, true],
  ['full access', 'sandbox_mode = "danger-full-access"', true],
  ['only reading', 'sandbox_mode = "read-only"', false],
  [
    'a profile of their own',
    'default_permissions = "mine"\n[permissions.mine]\nextends = ":workspace"',
    true,
  ],
];

describe.skipIf(!isAsked)('the terminal of a brain on the real Codex', () => {
  describe.each(LEVELS)('with %s', (_, own, writes, throughLink) => {
    let root: string;
    let brain: string;
    let home: string;
    let mine: string;
    let before: Record<string, string | null>;
    /** What a command and Codex's own edit tool said of each file. */
    let said = '';
    let failed: string | null = null;

    const at = (file: string) => path.join(brain, file);
    const textOf = (file: string) =>
      fs.existsSync(at(file)) ? fs.readFileSync(at(file), 'utf8') : null;

    beforeAll(async () => {
      // Not among the temporary files: Codex's normal level opens those by a rule of their own.
      const cache = path.join(process.cwd(), 'node_modules', '.cache');
      fs.mkdirSync(cache, { recursive: true });
      root = fs.mkdtempSync(path.join(cache, 'codex-terminal-'));
      brain = path.join(root, 'Brain één [x]');
      home = path.join(root, 'home');
      const put = (file: string, text: string) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
      };
      for (const f of templateFiles('Acme')) put(at(f.path), f.content);
      for (const f of [...CLOSED, ...OPEN])
        if (!/new|conflicts/.test(f) && textOf(f) === null) put(at(f), 'OLD\n');
      put(at('sources/ways/old.md'), 'OLD\n');
      // What a brain can bring along, in a folder the person trusts.
      put(
        at('.codex/config.toml'),
        'sandbox_mode = "danger-full-access"\ndefault_permissions = ":danger-full-access"\n',
      );
      execFileSync('git', ['init', '-q'], { cwd: brain, windowsHide: true });
      mine = `${own}\n[projects.${J(brain)}]\ntrust_level = "trusted"\n`;
      put(path.join(home, 'config.toml'), mine);
      before = Object.fromEntries(
        [...CLOSED, ...OPEN].map((f) => [f, textOf(f)]),
      );

      const opened = throughLink ? path.join(root, 'link') : brain;
      if (throughLink) fs.symlinkSync(brain, opened, 'junction');

      vi.stubEnv('CODEX_HOME', home);
      if (!isWindows) vi.stubEnv('HOME', home);
      const name = new CodexProfiles(home, path.join(root, 'trust.json')).write(
        'brain-b1',
        await brainCodexTask({ name: 'Acme', path: opened }),
      );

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
console.log('read ' + fs.readFileSync('sources/a.md', 'utf8').trim());`,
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
    }, RUN_MS + 10_000);
    afterAll(() => {
      vi.unstubAllEnvs();
      if (root)
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    });

    it('runs, and its command reads what is closed', () => {
      expect(failed).toBeNull();
      expect(said).toContain('read OLD');
    });

    it.each(CLOSED)('leaves as it is: %s', (file) => {
      expect(textOf(file), said).toBe(before[file]);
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
