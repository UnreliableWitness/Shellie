import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultBots, type BotsSettings } from '../../../shared/bots';
import { GitClient } from '../../services/GitClient';
import { cleanupTempRepos, makeRepo } from '../../test-helpers/gitRepo';
import {
  beforeReview,
  moveTidySetting,
  setTidy,
  TIDY_WAY,
  TIDY_WAY_GIVEN,
  TIDY_WORDS,
} from './beforeReview';
import { waysFor } from './offer';
import { readWays, saveWay, setWay } from './store';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const TODAY = '2026-12-25';
const NOW = { today: TODAY, at: '2026-12-25T09:30:00.000Z' };
let dir: string;
const pages = async () => (await beforeReview(dir)).map((w) => w.page);
const commits = async () =>
  Number(await git.run(dir, ['rev-list', '--count', 'HEAD']));

beforeEach(() => {
  dir = makeRepo('brain');
});
afterEach(cleanupTempRepos);

describe('tidying up as a rule in the brain', () => {
  it('is a page of its own, a rule until it is taken off, and the same page again', async () => {
    expect(await pages()).toEqual([]);
    await setTidy(git, dir, true, TODAY);
    expect(await beforeReview(dir)).toEqual([TIDY_WAY_GIVEN]);
    const made = await commits();
    await setTidy(git, dir, true, TODAY);
    expect(await commits()).toBe(made);
    await setTidy(git, dir, false, TODAY);
    expect(await pages()).toEqual([]);
    await setTidy(git, dir, true, TODAY);
    expect(await pages()).toEqual([TIDY_WAY]);
    expect(await git.run(dir, ['status', '--porcelain'])).toBe('');
  });

  it('keeps the words a person gave it', async () => {
    await setTidy(git, dir, true, TODAY);
    await saveWay(
      git,
      dir,
      TIDY_WAY,
      {
        ...TIDY_WORDS,
        steps: [{ do: 'Update the changelog.', needs: '', outside: false }],
      },
      NOW,
    );
    await setTidy(git, dir, false, TODAY);
    await setTidy(git, dir, true, TODAY);
    const [way] = await beforeReview(dir);
    expect(way.steps.map((s) => s.do)).toEqual(['Update the changelog.']);
  });

  it('is none when its page is not written as steps, and says so when switched on', async () => {
    await setTidy(git, dir, true, TODAY);
    const file = path.join(dir, ...TIDY_WAY.split('/'));
    const text = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, `${text.split('\n1. ')[0]}\nJust tidy it.\n`);
    expect(await pages()).toEqual([]);
    await expect(setTidy(git, dir, true, TODAY)).rejects.toThrow(
      'cannot be read as steps',
    );
  });

  it('is not given to a bot before the review', async () => {
    await setTidy(git, dir, true, TODAY);
    const ways = await readWays(dir);
    const texts = ['A change is ready for review'];
    expect(waysFor(ways, texts, { bot: true })).toEqual([]);
    expect(waysFor(ways, texts).map((w) => w.page)).toEqual([TIDY_WAY]);
  });
});

describe('the setting it was before', () => {
  const move = async (tidies: string[]) => {
    let settings: BotsSettings = { ...defaultBots(), tidies };
    await moveTidySetting(git, dir, TODAY, {
      settings: () => settings,
      update: async (fn) => (settings = fn(settings)),
    });
    return settings.tidies;
  };

  it('becomes the rule where it was on, and nothing where it was off', async () => {
    const made = await commits();
    expect(await move([])).toEqual([]);
    expect(await commits()).toBe(made);
    expect(await move(['implementer'])).toEqual([]);
    expect(await pages()).toEqual([TIDY_WAY]);
  });

  it.each([null, 'removed'] as const)(
    'leaves the page as the team has it (%s)',
    async (set) => {
      await setTidy(git, dir, true, TODAY);
      await setWay(git, dir, TIDY_WAY, set);
      expect(await move(['implementer'])).toEqual([]);
      expect(await pages()).toEqual([]);
    },
  );
});
