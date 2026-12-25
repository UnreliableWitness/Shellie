/**
 * The ways of working a dream may turn into a rule for a repository: those a person pinned in the project's brain. A
 * new rule, skill or agent rests on one and names its page, so that a habit has one home and the rule points back at it.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { DreamRepoState } from '../../shared/dreams';
import { withoutHidden, type WayPageRow } from '../../shared/ways';
import { configFlags, GitError, type GitClient } from '../services/GitClient';

/** The file in a dream's data folder that holds them. */
export const WAYS_FILE = 'ways.md';
/** At most this many go to one dream. */
export const MAX_RULE_WAYS = 20;

/** A pinned way as a dream reads it. */
export type RuleWay = Pick<
  WayPageRow,
  'page' | 'title' | 'when' | 'steps' | 'ends'
>;

/** The ways a rule may be made from: pinned, and with steps that can be read. */
export const pinnedWays = (ways: readonly WayPageRow[]): RuleWay[] =>
  ways.filter((w) => w.state === 'pinned' && !w.loose && w.steps.length > 0);

/** The pages among `ways` that a file in the allowed folders of the worktree names: their rule is there. */
async function named(
  git: Pick<GitClient, 'run'>,
  worktree: string,
  folders: string[],
  ways: readonly RuleWay[],
  config: string[],
): Promise<Set<string>> {
  if (ways.length === 0 || folders.length === 0) return new Set();
  const out = await git
    .run(worktree, [
      ...configFlags(config),
      '--literal-pathspecs',
      'grep',
      '-hoF',
      ...ways.flatMap((w) => ['-e', w.page]),
      '--',
      ...folders,
    ])
    .catch((e: unknown) => {
      // Nothing matches.
      if (e instanceof GitError && e.code === 1) return '';
      throw e;
    });
  return new Set(out.split('\n').map((l) => l.trim()));
}

/** The pinned ways that are still to be judged for this repo: no rule there names them, and none was proposed before. */
export async function waysForRules(
  git: Pick<GitClient, 'run'>,
  o: {
    worktree: string;
    folders: string[];
    ways: readonly RuleWay[];
    state: Pick<DreamRepoState, 'ruledWays'>;
    config: string[];
  },
): Promise<RuleWay[]> {
  const open = o.ways.filter((w) => !o.state.ruledWays.includes(w.page));
  const there = await named(git, o.worktree, o.folders, open, o.config);
  return open.filter((w) => !there.has(w.page)).slice(0, MAX_RULE_WAYS);
}

/** Writes the ways for the agent to read; no file when there are none. */
export async function writeRuleWays(
  dataDir: string,
  ways: readonly RuleWay[],
): Promise<void> {
  if (ways.length === 0) return;
  const text = ways.map((w) =>
    [
      `## ${w.page}`,
      '',
      `When ${withoutHidden(w.when)}:`,
      '',
      ...w.steps.map(
        (s, i) =>
          `${i + 1}. ${withoutHidden(s.do)}${s.needs ? ` (needs: ${withoutHidden(s.needs)})` : ''}`,
      ),
      ...(w.ends ? ['', `It ends well when: ${withoutHidden(w.ends)}`] : []),
      '',
    ].join('\n'),
  );
  await fs.writeFile(
    path.join(dataDir, WAYS_FILE),
    `# Ways of working a person pinned\n\n${text.join('\n')}`,
    'utf8',
  );
}

/** Which of these files the repo has at `sha`. */
export async function filesAt(
  git: Pick<GitClient, 'run'>,
  worktree: string,
  sha: string,
  files: readonly string[],
  config: string[],
): Promise<Set<string>> {
  if (files.length === 0) return new Set();
  const out = await git.run(worktree, [
    ...configFlags(config),
    '--literal-pathspecs',
    'ls-tree',
    '-r',
    '-z',
    '--name-only',
    sha,
    '--',
    ...files,
  ]);
  return new Set(out.split('\0').filter(Boolean));
}
