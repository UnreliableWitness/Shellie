/**
 * The ways of working a dream may turn into a rule for a repository: those a person pinned in the project's brain. A
 * new rule, skill or agent rests on one and names its page, so that a habit has one home and the rule points back at it.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { DreamRepoState } from '../../shared/dreams';
import {
  withoutHidden,
  type SettledPair,
  type WayPageRow,
} from '../../shared/ways';
import { madeFrom, madeFromLine } from '../brain/ways/ruleFiles';
import { configFlags, GitError, type GitClient } from '../services/GitClient';

/** The file in a dream's data folder that holds them. */
export const WAYS_FILE = 'ways.md';
/** At most this many go to one dream. */
export const MAX_RULE_WAYS = 20;

/** A pinned way as a dream reads it. */
export type RuleWay = Pick<
  WayPageRow,
  'page' | 'title' | 'when' | 'steps' | 'ends' | 'changed'
> & {
  /** The rule this repo has of it, by its path, when the way changed since: that file is to follow. */
  ruleFile?: string;
  /** The files here with a rule that says the opposite, which a person found wrong beside this way. */
  against?: string[];
};

/**
 * The ways a rule may be made from: pinned, and with steps that can be read. `settled`: what a person said of a way
 * beside a rule of this repository.
 */
export const pinnedWays = (
  ways: readonly WayPageRow[],
  repoId = '',
  settled: readonly SettledPair[] = [],
): RuleWay[] =>
  ways
    .filter((w) => w.state === 'pinned' && !w.loose && w.steps.length > 0)
    .map((w) => {
      const against = settled.flatMap((p) =>
        p.page === w.page && p.repoId === repoId && p.answer === 'way'
          ? p.file
          : [],
      );
      return against.length ? { ...w, against: [...new Set(against)] } : w;
    });

/** The pages among `ways` that a file in the allowed folders of the worktree names, with those files, by path. */
async function named(
  git: Pick<GitClient, 'run'>,
  worktree: string,
  folders: string[],
  ways: readonly RuleWay[],
  config: string[],
): Promise<Map<string, string[]>> {
  if (ways.length === 0 || folders.length === 0) return new Map();
  const out = await git
    .run(worktree, [
      ...configFlags(config),
      '--literal-pathspecs',
      'grep',
      // The person's own settings add these.
      '--no-line-number',
      '--no-column',
      '--no-color',
      '-zoF',
      ...ways.flatMap((w) => ['-e', w.page]),
      '--',
      ...folders,
    ])
    .catch((e: unknown) => {
      // Nothing matches.
      if (e instanceof GitError && e.code === 1) return '';
      throw e;
    });
  const files = new Map<string, string[]>();
  for (const line of out.split('\n')) {
    const [file, page] = line.split('\0').map((x) => x.trim());
    if (page) files.set(page, [...(files.get(page) ?? []), file]);
  }
  return files;
}

/** The rule made from the way among these files, and from when its words are; null when they only mention it. */
async function ruleOf(
  git: Pick<GitClient, 'run'>,
  worktree: string,
  files: readonly string[],
  page: string,
  config: string[],
): Promise<{ file: string; asOf: number | null } | null> {
  for (const file of files) {
    const text = await fs
      .readFile(path.join(worktree, ...file.split('/')), 'utf8')
      .catch(() => '');
    const from = madeFrom(text).find((x) => x.page === page);
    if (from)
      return {
        file,
        asOf: from.asOf ?? (await committedAt(git, worktree, file, config)),
      };
  }
  return null;
}

/** When a file of the worktree was last committed, in ms; null when git does not say. */
async function committedAt(
  git: Pick<GitClient, 'run'>,
  worktree: string,
  file: string,
  config: string[],
): Promise<number | null> {
  const out = await git.run(worktree, [
    ...configFlags(config),
    '--literal-pathspecs',
    'log',
    '-1',
    '--format=%cI',
    '--',
    file,
  ]);
  const at = Date.parse(out.trim());
  return Number.isNaN(at) ? null : at;
}

/**
 * The pinned ways that are still to be judged for this repo: those a person changed after the rule here was made from
 * them, each change once, and those that no rule here names and none was proposed for before.
 */
export async function waysForRules(
  git: Pick<GitClient, 'run'>,
  o: {
    worktree: string;
    folders: string[];
    ways: readonly RuleWay[];
    state: Pick<DreamRepoState, 'ruledWays' | 'ruledChanges'>;
    config: string[];
  },
): Promise<RuleWay[]> {
  const there = await named(git, o.worktree, o.folders, o.ways, o.config);
  const changed: RuleWay[] = [];
  for (const w of o.ways) {
    const files = there.get(w.page);
    if (!files || !w.changed) continue;
    if (o.state.ruledChanges[w.page] === w.changed) continue;
    const rule = await ruleOf(git, o.worktree, files, w.page, o.config);
    if (rule && rule.asOf !== null && Date.parse(w.changed) > rule.asOf)
      changed.push({ ...w, ruleFile: rule.file });
  }
  const fresh = o.ways.filter(
    (w) => !there.has(w.page) && !o.state.ruledWays.includes(w.page),
  );
  return [...changed, ...fresh].slice(0, MAX_RULE_WAYS);
}

/** Writes the ways for the agent to read, as they are at `asOf`; no file when there are none. */
export async function writeRuleWays(
  dataDir: string,
  ways: readonly RuleWay[],
  asOf: string,
): Promise<void> {
  if (ways.length === 0) return;
  const text = ways.map((w) =>
    [
      `## ${w.page}`,
      '',
      ...(w.ruleFile
        ? [
            `It is a rule here already, in \`${w.ruleFile}\`. The way changed since: bring that file in line with it.`,
            '',
          ]
        : []),
      ...(w.against
        ? [
            `A person chose it over a rule here that says something else, in ${w.against.map((f) => `\`${f}\``).join(', ')}: change that rule, when the file is in the allowed folders.`,
            '',
          ]
        : []),
      `When ${withoutHidden(w.when)}:`,
      '',
      ...w.steps.map(
        (s, i) =>
          `${i + 1}. ${withoutHidden(s.do)}${s.needs ? ` (needs: ${withoutHidden(s.needs)})` : ''}`,
      ),
      ...(w.ends ? ['', `It ends well when: ${withoutHidden(w.ends)}`] : []),
      '',
      `The last line of its file: ${madeFromLine(w.page, asOf)}`,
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
