import { isClaudeProtected, sameName } from './claudeProtected';

/**
 * A bot that starts on a failed build makes a fix: an edit in a worktree that Shellie turns into one commit and
 * keeps on the computer that ran it, for that colleague to push, open as a pull request, or discard.
 */
export const FIX_LIMITS = {
  why: 800,
  step: 120,
  /** The end of each failed step's log that the agent gets, in lines and in characters over all steps. */
  logLines: 400,
  logChars: 60_000,
  /** The diff kept with a fix for the card. */
  diff: 60_000,
  /** Fixes for one branch on one day. */
  perBranchPerDay: 2,
  /** How far back the builds to try a bot on go, in days. */
  tryDays: 30,
} as const;

/** Builds are numbered from 1 like work items and pull requests: a build is kept two billion up. */
const BUILD_KEY = 2_000_000_000;
export const buildKey = (buildId: number): number => BUILD_KEY + buildId;
export const isBuildKey = (n: number): boolean => n > BUILD_KEY;
export const buildOfKey = (n: number): number => n - BUILD_KEY;

/** Where every bot's marks are, as a ref without `refs/`. */
export const BOT_MARKS_PREFIX = 'shellie/bots/';

/** The mark a bot leaves on a build it took: a git ref in the build's repository, made once. */
export const buildMark = (botId: string, buildId: number): string =>
  `refs/${buildMarks(botId)}${buildId}`;
export const buildMarks = (botId: string): string =>
  `${BOT_MARKS_PREFIX}${botId}/build-`;

const MARK = /^(?:refs\/)?shellie\/bots\/([a-z][a-z0-9-]*)\/build-(\d+)$/;
/** The bot and build of a `buildMark`, with or without `refs/`; null for any other name. */
export function parseBuildMark(
  ref: string,
): { botId: string; buildId: number } | null {
  const m = MARK.exec(ref);
  return m ? { botId: m[1], buildId: Number(m[2]) } : null;
}

/** Where a fix's commit is kept reachable in the colleague's clone while it waits. */
export const fixRef = (runId: string): string => `refs/shellie/fixes/${runId}`;
/** The branch a fix for a main branch's build is pushed to. */
export const fixBranch = (buildId: number): string => `bot/ci-fix-${buildId}`;
/** The build a `fixBranch` names; null for any other branch. */
export function buildOfFixBranch(branch: string): number | null {
  const m = /^bot\/ci-fix-(\d+)$/.exec(branch);
  return m ? Number(m[1]) : null;
}

type FixState =
  /** It waits for the colleague whose computer made it. */
  | 'waiting'
  | 'pushed'
  | 'opened'
  | 'discarded'
  /** The branch moved, or a newer build passed: it can only be discarded. */
  | 'stale';

/** What a failed-build bot's run was about and came to, as the run keeps it. */
export type FixResult = {
  buildId: number;
  buildNumber: string;
  pipeline: string;
  repo: string;
  repoId: string;
  /** The branch the fix goes to (a pull request's source branch), or is proposed for (a main branch). */
  branch: string;
  /** The pull request the build validated; null for a build of a branch. */
  prId: number | null;
  url: string;
  /** The step that failed, as Azure Pipelines names it. */
  step: string;
  why: string;
  /** The commit the build ran on, which the fix is made on. */
  base: string;
  /** The fix; null when the bot changed nothing. */
  commit: string | null;
  files: string[];
  /** Files the agent changed that a bot may not: put back as they were. */
  left: string[];
  diff: string;
  state: FixState | null;
  /** The pull request that was opened for it. */
  opened?: string;
};

const AGENT_FILES = ['opencode.json', 'opencode.jsonc', '.opencode'];
const PIPELINE_DIRS = ['.azuredevops', '.github', '.githooks'];

/** What `isFixProtected` holds, in words a person reads. */
export const FIX_PROTECTED_WORDS =
  'the pipeline, hooks, an agent’s settings or a file that starts programs by itself';

/**
 * Whether a repo-relative path is one a fix may not change: the pipeline's own definition (a fix that edits the
 * check is no fix), hooks, the agents' own configuration, and what Claude Code protects, whichever agent ran.
 * `pipelineFile`: the file the failed pipeline is defined in, when Azure DevOps names one.
 */
export function isFixProtected(
  path: string,
  pipelineFile: string | null = null,
): boolean {
  const plain = (x: string) =>
    x.replaceAll('\\', '/').replace(/^\/+/, '').split('/').map(sameName);
  const segments = plain(path);
  const name = segments.at(-1) ?? '';
  return (
    isClaudeProtected(path) ||
    segments.some(
      (s, i) =>
        PIPELINE_DIRS.includes(s) ||
        AGENT_FILES.includes(s) ||
        // Hook scripts of a tool (`.apm/hooks/`): a `hooks` folder in a dot folder. `src/hooks/` is code.
        (s === 'hooks' && segments.slice(0, i).some((x) => x.startsWith('.'))),
    ) ||
    /^azure-pipelines.*\.ya?ml$/.test(name) ||
    (pipelineFile !== null &&
      segments.join('/') === plain(pipelineFile).join('/'))
  );
}

/** What a fix that waits is, said the same way on the card, the run's page, the try and in the commit. */
export const FIX_UNTESTED =
  'Shellie did not build or test this fix; the next build will.';
/** Where the fix is until the colleague acts, by what they can do with it. */
export const fixStays = (onPr: boolean): string =>
  onPr
    ? 'It stays on this computer until you push it.'
    : 'It stays on this computer until you open a pull request.';

/** What a fix run came to, in a few words. */
export const fixSaid = (f: Pick<FixResult, 'commit' | 'state'>): string =>
  f.commit === null
    ? 'No fix'
    : f.state === 'pushed'
      ? 'Fix pushed'
      : f.state === 'opened'
        ? 'Fix opened as a pull request'
        : f.state === 'discarded'
          ? 'Fix discarded'
          : f.state === 'stale'
            ? 'Fix went stale'
            : 'A fix waits for you';

/**
 * The model's words as they are shown in Shellie and written in a commit message: one line, no address, and
 * nothing Azure DevOps would read as a work item, a pull request or a person. Not escaped: neither place reads
 * markdown. What goes into a pull request's description is made plain there.
 */
export function fixText(text: string, max: number): string {
  const flat = text
    .replace(/\s+/g, ' ')
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, '')
    .replace(/mailto:\S*/gi, '')
    .replace(/www\.\S*/gi, '')
    .replace(/@/g, 'at ')
    .replace(/#(?=\d)/g, '# ')
    .replace(/!(?=\d)/g, '! ')
    .replace(/ {2,}/g, ' ')
    .trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}
