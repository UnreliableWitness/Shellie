/** The way "tidy up a change before its review": a page of the brain, which a person switches on and off as a rule. */
import type { BotsSettings } from '../../../shared/bots';
import { cleanSteps, type WayWords } from '../../../shared/ways';
import type { GitClient } from '../../services/GitClient';
import { withBrainGit } from '../gitMutex';
import { reviewRules, type GivenWay } from './offer';
import { addRule, readWayPages, setWay } from './store';

type Git = Pick<GitClient, 'run'>;

/** Always this page, so two computers that switch it on make one way of it. */
export const TIDY_WAY = 'wiki/way-tidy-up-before-the-review.md';

/** Its words when it is new; what a person makes of them after that is theirs. */
export const TIDY_WORDS: WayWords = {
  when: 'a change is ready for review',
  steps: [
    'Use what the codebase has already in place of a new helper, type or component that does the same.',
    'Take out what is more than it needs to be: unused code, options nobody asked for, copies of the same lines, a detour where a straight way does it.',
    'Take out wasted work: the same thing read or computed again and again, or done for everything where a part is enough.',
    'Turn a quick patch into a fix of the cause one place deeper, when that stays within what this change is about.',
  ].map((what) => ({ do: what, needs: '', outside: false })),
  ends: 'the code does the same as before, and the tests prove as much',
  moment: 'review',
};

const NOT_STEPS =
  'The page of this way of working cannot be read as steps, so no bot can follow it. Change it in the brain, under Ways of working.';

/** What a bot that builds does with its change before the review; none when no such way is a rule. */
export const beforeReview = async (dir: string): Promise<GivenWay[]> =>
  reviewRules(await readWayPages(dir));

/** The way as it is without a brain's page: for a tidying up that goes on after its rule was taken away. */
export const TIDY_WAY_GIVEN: GivenWay = {
  page: TIDY_WAY,
  when: TIDY_WORDS.when,
  steps: cleanSteps(TIDY_WORDS.steps),
  ends: TIDY_WORDS.ends,
  as: 'rule',
  full: true,
  loose: false,
};

/** Makes tidying up a rule, with a page of its own when there is none, or an idea again. */
export const setTidy = (
  git: Git,
  dir: string,
  on: boolean,
  today: string,
): Promise<void> =>
  withBrainGit(dir, async () => {
    const ways = (await readWayPages(dir)).filter((w) => w.moment === 'review');
    if (!on) {
      for (const w of ways)
        if (w.state === 'pinned') await setWay(git, dir, w.page, null);
      return;
    }
    if (reviewRules(ways).length > 0) return;
    if (await addRule(git, dir, TIDY_WAY, { ...TIDY_WORDS, today })) return;
    const own = ways.find((w) => w.page === TIDY_WAY);
    if (!own || own.loose) throw new Error(NOT_STEPS);
    await setWay(git, dir, TIDY_WAY, 'pinned');
  });

/**
 * Before 2026-12-25 this was a setting of one computer. Where it was on, the brain gets the rule; a page that is there
 * already stays as the team has it. The setting is off after that.
 */
export async function moveTidySetting(
  git: Git,
  dir: string,
  today: string,
  o: {
    settings: () => BotsSettings;
    update: (fn: (s: BotsSettings) => BotsSettings) => Promise<unknown>;
  },
): Promise<void> {
  if (o.settings().tidies.length === 0) return;
  await withBrainGit(dir, () =>
    addRule(git, dir, TIDY_WAY, { ...TIDY_WORDS, today }),
  );
  await o.update((s) => ({ ...s, tidies: [] }));
}
