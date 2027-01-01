import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testPlatform } from '../test-helpers/shell';
import { withSettings } from '../test-helpers/writeGuard';
import { SettingsRefusal } from './opencodePerson';
import { PluginRefusal, prepareOpencodeRun } from './opencodeRun';
import { onlyTools } from './opencodeUnattended';
import { UnguardedRun } from './opencodeWriteGuard';
import type { runWithInput } from './run';

type Run = typeof runWithInput;
let dir: string;
beforeEach(() => {
  dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-oc-run-')),
  );
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const prepared = (
  run: Run,
  o: Partial<Parameters<typeof prepareOpencodeRun>[1]> = {},
) =>
  prepareOpencodeRun(
    { platform: testPlatform(), run },
    { cwd: dir, guarded: true, ...o },
  );
const config = {
  OPENCODE_CONFIG_CONTENT: JSON.stringify(onlyTools({})),
};

describe('the setup of an OpenCode run without a person', () => {
  it('guards the run when asked, and gives the run itself when not', async () => {
    // An OpenCode that never loads the guard.
    const run = withSettings(
      vi.fn<Run>(async (_, o) => {
        o.onLine?.('{"type":"step_start"}');
        return '';
      }),
    );
    const guarded = await prepared(run);
    await expect(
      guarded.run(
        { command: 'opencode', args: [], env: config },
        { cwd: dir, input: '', timeoutMs: 1000, env: config },
      ),
    ).rejects.toBeInstanceOf(UnguardedRun);
    expect((await prepared(run, { guarded: false })).run).toBe(run);
  });

  it('refuses a folder with a plugin of its own, in the words it is given', async () => {
    fs.mkdirSync(path.join(dir, '.opencode', 'plugin'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.opencode', 'plugin', 'a.js'), '');
    const run = vi.fn<Run>(withSettings(async () => ''));
    const e = await prepared(run, { pluginHint: 'write it yourself' }).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(PluginRefusal);
    expect((e as Error).message).toBe(
      'OpenCode was not started: this folder has an OpenCode plugin of its own (.opencode/plugin/a.js). Remove it, or write it yourself.',
    );
    expect(run).not.toHaveBeenCalled();
    await expect(prepared(run, { skipPlugins: true })).resolves.toMatchObject({
      person: {},
    });
  });

  it('passes a refusal of the person’s settings on as it is', async () => {
    await expect(prepared(async () => 'not settings')).rejects.toBeInstanceOf(
      SettingsRefusal,
    );
  });

  it('puts the unattended settings over the environment it is given', async () => {
    const run = vi.fn<Run>(withSettings(async () => ''));
    const { env } = await prepared(run, {
      baseEnv: { A: '1', OPENCODE_CONFIG: 'mine.json', PWD: '/elsewhere' },
    });
    expect(env).toMatchObject({
      A: '1',
      OPENCODE_CONFIG: '',
      OPENCODE_DISABLE_PROJECT_CONFIG: '1',
      PWD: dir,
    });
    expect(run.mock.calls[0]?.[1].env).toMatchObject({ A: '1' });
  });
});
