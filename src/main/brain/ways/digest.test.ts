import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Brain, BrainJob } from '../../../shared/brain';
import { GitClient } from '../../services/GitClient';
import { cleanupTempRepos, makeRepo } from '../../test-helpers/gitRepo';
import { scaffoldBrain } from '../scaffold';
import { TEMPLATES_VERSION } from '../templates';
import { createWaysDigestHook } from './digest';
import { keepLearned, keepUse, wayPageText } from './store';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
let brainDir: string;

beforeEach(async () => {
  brainDir = makeRepo('brain');
  await scaffoldBrain(git, brainDir, 'b');
});
afterEach(() => cleanupTempRepos());

const WAY = {
  known: null,
  when: 'When a screen changes.',
  steps: [{ do: 'Look at it.', needs: '', outside: false }],
  ends: '',
};
const learned = (work: string, ago: number, from: 'finish' | 'review') =>
  keepLearned(git, brainDir, {
    work,
    title: `Secret title of ${work}`,
    from,
    install: 'aaaaaaaa-1111',
    today: '2026-12-01',
    at: new Date(NOW - ago * DAY).toISOString(),
    ways: [
      from === 'review'
        ? { ...WAY, known: 'wiki/way-a-screen-changes.md' }
        : WAY,
    ],
  });
const prompt = (
  kind: BrainJob['kind'] = 'digest',
  templatesVersion = TEMPLATES_VERSION,
) =>
  createWaysDigestHook({
    brain: () => ({ path: brainDir, templatesVersion }) as Brain,
    now: () => new Date(NOW),
  }).promptFor({ brainId: 'b1', kind } as BrainJob);

describe('the weekly digest and the ways of working', () => {
  it('keeps the default prompt for no ways and for a quiet week', async () => {
    expect(await prompt()).toBeUndefined();
    await learned('item-1', 10, 'finish');
    expect(await prompt()).toBeUndefined();
  });

  it('adds what changed this week, by the ways’ whens alone', async () => {
    await learned('item-1', 10, 'finish');
    await learned('item-2', 2, 'review');
    await learned('item-3', 1, 'review');
    expect(await prompt()).toBe(
      '/digest ## Ways of working this week\n\n- Feedback came back on: When a screen changes (2 times)',
    );
  });

  it('says what became proven and doubtful, without what a reader does not see, and one time as one', async () => {
    const page = (name: string, when: string) =>
      fs.writeFile(
        path.join(brainDir, `wiki/way-${name}.md`),
        wayPageText({ ...WAY, when: 'PLACE', today: '2026-12-01' }).replace(
          'when: PLACE',
          `when: ${JSON.stringify(when)}`,
        ),
      );
    await page('good', 'an ex\u200Bport runs.');
    await page('bad', 'When a but\u202Eton moves');
    for (const [name, end] of [
      ['good', 'good'],
      ['bad', 'bad'],
    ] as const)
      for (const n of [1, 2, 3])
        await keepUse(git, brainDir, {
          format: 1,
          work: `${name}-${n}`,
          title: `Secret title of ${name}`,
          at: new Date(NOW - 9 * DAY).toISOString(),
          install: 'aaaaaaaa',
          by: 'person',
          ways: [{ page: `wiki/way-${name}.md`, steps: [1], of: 1 }],
          end,
          endAt: new Date(NOW - DAY).toISOString(),
        });
    await learned('item-1', 10, 'finish');
    await learned('item-2', 2, 'review');
    expect(await prompt()).toBe(
      [
        '/digest ## Ways of working this week\n',
        '- Became proven: When an export runs',
        '- Became doubtful: When a button moves',
        '- Feedback came back on: When a screen changes (1 time)',
      ].join('\n'),
    );
  });

  it('is only the digest’s, and only for skills that know the section', async () => {
    await learned('item-1', 10, 'finish');
    await learned('item-2', 2, 'review');
    expect(await prompt('sync')).toBeUndefined();
    expect(await prompt('digest', 24)).toBeUndefined();
  });
});
