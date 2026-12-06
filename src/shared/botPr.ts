import { plain } from './botComment';
import { buildOfKey, isBuildKey } from './botFix';
import { bare, linesOf, paragraphs, said } from './botCustom';

/**
 * What a bot that starts on a pull request hands back, and what Shellie writes on the pull request from it. As
 * with every bot, the model's words go in as plain text only, in a colleague's name.
 */
export const PR_LIMITS = {
  summary: 1500,
  says: 600,
  /** Comments on lines at the first review of a pull request, and at a later one ("Since version N"). */
  findings: 10,
  followUpFindings: 3,
  /** A later review's summary: a sentence or two. */
  followUpSummary: 400,
  /**
   * How long a pull request must be quiet (no newer push) before the bot reads its newest version: before the first
   * review, the second, and the third and later. Nobody likes a bot that comments on every push.
   */
  quietMs: [10 * 60_000, 30 * 60_000, 2 * 60 * 60_000],
} as const;

/** How long the newest version must be quiet, after `reviews` reviews of the pull request by this bot. */
export const prQuietMs = (reviews: number): number =>
  PR_LIMITS.quietMs[Math.min(reviews, PR_LIMITS.quietMs.length - 1)];

/** The statuses a bot keeps on a pull request (its claim, its mark) carry this genre and the bot's id as name. */
export const PR_GENRE = 'shellie-bot';

/**
 * Pull requests and work items are both numbered from 1. Where the bots of a computer keep things by "the item's
 * number" (the line of work, what to leave alone for an hour, a run), a pull request goes under this much more.
 */
const PR_KEY = 1_000_000_000;
export const prKey = (prId: number): number => PR_KEY + prId;
export const isPrKey = (n: number): boolean => n > PR_KEY && n <= 2 * PR_KEY;
export const prOfKey = (n: number): number => n - PR_KEY;

/**
 * What a run was about, in a sentence: `#12`, `pull request 9`, or a build as people see it in Azure DevOps: its
 * pipeline and number (`CI 20261206.3`), read from its title (`CI 20261206.3 on main`); `build 31` without one.
 */
export const itemName = (n: number, title?: string | null): string => {
  if (isBuildKey(n)) {
    // A branch has no spaces: the last " on " ends the pipeline's name and number.
    const at = title ? title.lastIndexOf(' on ') : -1;
    return title && at > 0 ? title.slice(0, at) : `build ${buildOfKey(n)}`;
  }
  return isPrKey(n) ? `pull request ${prOfKey(n)}` : `#${n}`;
};

/** What a pull request bot's run came to, in a few words. */
export const prSaid = (r: { nothing: boolean; findings: number }): string =>
  r.nothing
    ? 'Nothing to say'
    : r.findings === 0
      ? 'A summary'
      : `A summary and ${r.findings} ${r.findings === 1 ? 'comment' : 'comments'} on lines`;

/** Something the bot says about one line of the change. */
export type PrFinding = { file: string; line: number; says: string };

/** A report that was checked: every finding is on a line the change has. */
export type PrReport =
  | { nothing: true }
  | {
      nothing: false;
      summary: string;
      findings: PrFinding[];
      /** How many findings were left out. */
      dropped: number;
    };

/** What a pull request bot's run was about and came to, as the run keeps it. */
export type PrResult = {
  id: number;
  repo: string;
  /** The pushed version (iteration) it read. */
  version: number;
  url: string;
  /** The comments on lines, as they were (or would be) posted. */
  findings: PrFinding[];
};

/** The last line of a bot's summary: whose bot, whose computer, and which version of the pull request it read. */
export const prSignature = (
  name: string,
  person: string,
  version: number,
): string =>
  `${said(name)}, by Shellie · ran on ${said(person)}’s computer · version ${version}`;

export function renderPrSummary(
  r: { summary: string; findings: number },
  o: {
    name: string;
    person: string;
    version: number;
    /** The version the bot read last time: the summary then says only what is new since. */
    since?: number;
  },
): string {
  const since = `Since version ${o.since}:`;
  return [
    o.since === undefined
      ? paragraphs(r.summary, PR_LIMITS.summary)
      : paragraphs(
          r.summary.trim().toLowerCase().startsWith(since.toLowerCase())
            ? r.summary.trim()
            : `${since} ${r.summary.trim()}`,
          PR_LIMITS.followUpSummary,
        ),
    ...(r.findings > 0
      ? [
          `${r.findings} ${r.findings === 1 ? 'comment' : 'comments'} on lines of the change.`,
        ]
      : []),
    prSignature(o.name, o.person, o.version),
  ].join('\n\n');
}

/** A comment on a line: what the bot says, and whose bot says it. */
export const renderPrFinding = (says: string, name: string): string =>
  `${paragraphs(says, PR_LIMITS.says)}\n\n${said(name)}, by Shellie`;

/** Whether a thread's first comment is one of this bot's comments on a line. */
export const isPrFinding = (comment: string, name: string): boolean =>
  (linesOf(comment).at(-1) ?? '') === `${bare(said(name))}, by Shellie`;

/** Whether a thread's first comment is this bot's summary of that version, whoever's computer ran it. */
export function isPrSummary(
  comment: string,
  name: string,
  version: number,
): boolean {
  const last = linesOf(comment).at(-1) ?? '';
  return (
    last.startsWith(`${bare(said(name))}, by Shellie · ran on `) &&
    last.endsWith(` · version ${version}`)
  );
}

/** A pull request's title as one plain line. */
export const prTitleLine = (title: string): string => plain(title, 160);
