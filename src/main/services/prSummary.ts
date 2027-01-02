import { CLAUDE_UNATTENDED, PERSON_SETTINGS } from '../agents/claudeUnattended';
import { COMMENT_WORDS } from '../../shared/commentWords';
import { PR_JOB_TITLE, type PrSummaryModel } from '../../shared/prDraft';
import { clip } from '../../shared/text';
import type { PersonRules } from '../agents/opencodePerson';
import {
  AS_AGENT,
  onlyTools,
  unattendedEnv,
} from '../agents/opencodeUnattended';
import type { Turn } from '../sessions/sessionDigest';
import { opencodePermission } from '../secrets/deny';

/**
 * The "what changed and why" of a draft pull request (#111), written at Finish. This module is the headless writer
 * (Claude Code in print mode, else OpenCode) used when the task's own agent tab cannot be asked (src/main/prDraft):
 * from the work item, what was said in the task's sessions, the commits and the diff. The Finish page shows it for
 * editing; the PR description puts it above the commit list.
 */

/** The written text's limit: room is left for the heading, the commits and the cost line under PR_DESCRIPTION_MAX. */
export const PR_SUMMARY_MAX = 2500;
/** The prompt's limit in characters (about 15k tokens): enough for a typical branch, cheap on any model. */
export const PR_PROMPT_MAX = 60_000;
export const PR_SUMMARY_TIMEOUT_MS = 120_000;
/** A repo's own instructions for the description (its "Shellie skill"), committed at its root (not under .shellie/, which Shellie keeps out of git). */
export const PR_STYLE_FILE = '.shellie-pr.md';
const STYLE_MAX = 4_000;
const LOG_MAX = 12_000;
const STAT_MAX = 6_000;
/** The work item text (task.md: description, acceptance criteria, repro steps, comments). */
export const WORK_ITEM_MAX = 6_000;
/** What was said in the task's sessions: newest turns first until this, each turn cut at TURN_CUT. */
export const TURNS_MAX = 14_000;
export const TURN_CUT = 1_200;
const CUT = '\n[cut]';

export type PrSummaryContext = {
  /** e.g. "Bug 42: Fix it", or the task name. */
  heading: string;
  /** The task's `.shellie/task.md` (the whole work item and its comments), null when there is none. */
  workItem: string | null;
  /** `git log` of the branch with commit bodies. */
  log: string;
  /** `git diff --stat` of the branch. */
  stat: string;
  /** The branch's diff (lock files left out). */
  diff: string;
  /** What the developer and the agents said in the task's sessions, oldest first, Shellie's own requests left out. */
  turns: readonly Turn[];
  /** The repo's PR_STYLE_FILE, when it has one. */
  style: string | null;
};

/** At most `max` characters, and a word that says so when it was more. */
export const clipPart = (text: string, max: number): string =>
  text.length <= max ? text : text.slice(0, max - CUT.length) + CUT;

/** The description's shape and rules: the headless prompt and the request to a tab both use them. */
export const PR_SHAPE = `Write Markdown in this shape:
## What changed
2 to 4 short bullets in plain words, grouped by behaviour or area, not file by file.
## Why
1 or 2 sentences: the problem or goal, from the work item (its description and acceptance criteria), the session and the commit bodies.
## How it works
Only when the approach is not obvious from the bullets: the solution chosen, and what was tried or ruled out, in 1 or 2 sentences.
## How it was verified
Only when the session shows it: the tests or checks that ran and what they showed, and what was not verified.
## How to review
Only when something needs a reviewer's attention (a risky spot, a migration, a manual step, a known gap).

${COMMENT_WORDS}

Rules: at most ${PR_SUMMARY_MAX - 500} characters; no title line (the PR has its own); no commit list and no cost line (both are added below your text); do not mention AI, agents or how this description was written; do not invent anything the material does not show; write in the language of the commits.`;

const INSTRUCTIONS = `You write the description of a pull request for its reviewers. You get the work item, what the developer and their coding agent said during the task (how the problem was solved and checked), the commits and the diff. You may read files in the current folder (the branch's worktree) when the material does not explain a change.

${PR_SHAPE} Reply with the description only.`;

/** The session's turns within TURNS_MAX: the newest kept first, shown oldest first. */
export function turnsSection(turns: readonly Turn[]): string {
  const kept: string[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    const who = t.who === 'Developer' ? 'Developer' : 'Agent';
    const line = `${who}: ${clip(t.text.trim(), TURN_CUT).replace(/\n/g, '\n  ')}`;
    if (used + line.length > TURNS_MAX) break;
    kept.push(line);
    used += line.length + 1;
  }
  if (kept.length === 0) return '(none recorded)';
  const left = turns.length - kept.length;
  return [
    ...(left > 0 ? [`(${left} earlier turns left out)`] : []),
    ...kept.reverse(),
  ].join('\n');
}

/** The prompt for the headless writer, within PR_PROMPT_MAX: the diff gets what the other parts leave. */
export function prSummaryPrompt(c: PrSummaryContext): string {
  const parts = [
    INSTRUCTIONS,
    ...(c.style?.trim()
      ? [
          `The repo's own style guide for descriptions (it wins over the shape above):\n${clipPart(c.style.trim(), STYLE_MAX)}`,
        ]
      : []),
    `# Work item\n${c.heading}${c.workItem?.trim() ? `\n\n${clipPart(c.workItem.trim(), WORK_ITEM_MAX)}` : ''}`,
    `# What was done (the task's sessions)\n${turnsSection(c.turns)}`,
    `# Commits\n${clipPart(c.log.trim(), LOG_MAX) || '(none)'}`,
    `# Files changed\n${clipPart(c.stat.trim(), STAT_MAX) || '(none)'}`,
  ];
  const fixed = parts.join('\n\n').length + '\n\n# Diff\n'.length;
  const diff = clipPart(c.diff.trim(), Math.max(0, PR_PROMPT_MAX - fixed));
  return `${parts.join('\n\n')}\n\n# Diff\n${diff}`;
}

/** `opencode run` for the headless writer: json events, titled so the task's own sessions leave it out; the prompt goes on stdin. */
export function prOpencodeArgs(): string[] {
  return ['run', '--format', 'json', ...AS_AGENT, '--title', PR_JOB_TITLE];
}

/**
 * The OpenCode writer only reads: editing, shell commands, fetching and helpers are denied in its inline config, and so is
 * reading `denyRead` (the worktree's secret files, as patterns relative to it).
 */
export function prOpencodeEnv(
  /** The worktree it runs in. */
  folder: string,
  base: Record<string, string> = {},
  denyRead: readonly string[] = [],
  person?: PersonRules,
  /** False: it gets no tools at all. */
  reads = true,
): Record<string, string> {
  return {
    ...unattendedEnv(folder, base),
    OPENCODE_CONFIG_CONTENT: JSON.stringify(
      onlyTools(
        {
          edit: 'deny',
          bash: 'deny',
          webfetch: 'deny',
          // A description needs no helper.
          task: 'deny',
          // The last matching rule wins: everything may be read but the secret files.
          ...(denyRead.length > 0
            ? {
                read: {
                  '*': 'allow',
                  ...opencodePermission([...denyRead]).read,
                },
              }
            : {}),
          ...(!reads && {
            read: 'deny',
            glob: 'deny',
            grep: 'deny',
            list: 'deny',
            skill: 'deny',
          }),
        },
        person,
      ),
    ),
  };
}

/**
 * The flags for one print-mode run: JSON out, read-only tools, no MCP servers (their tool lists can be most of the
 * context), no saved session, a spending cap. Measured on a 48k-character prompt: about 23k tokens, 10 s, $0.10.
 */
export function prSummaryFlags(model: PrSummaryModel = 'sonnet'): string[] {
  return [
    '-p',
    '--output-format',
    'json',
    '--model',
    model,
    '--tools',
    'Read,Grep,Glob',
    '--strict-mcp-config',
    ...PERSON_SETTINGS,
    '--no-session-persistence',
    '--max-budget-usd',
    '0.50',
  ];
}

/** Also leaves the repo's and the user's CLAUDE.md out: the prompt has what the description needs. */
export const PR_SUMMARY_ENV: Record<string, string> = {
  ...CLAUDE_UNATTENDED,
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
};

/** The written text as the PR gets it: no code fence around it, no title line, within PR_SUMMARY_MAX. */
export function tidySummary(text: string): string {
  let t = text.trim();
  const fence = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(t);
  if (fence) t = fence[1].trim();
  t = t.replace(/^# [^\n]*\n+/, '').trim();
  if (t.length <= PR_SUMMARY_MAX) return t;
  const head = t.slice(0, PR_SUMMARY_MAX - 1);
  const nl = head.lastIndexOf('\n');
  return `${(nl > PR_SUMMARY_MAX / 2 ? head.slice(0, nl) : head).trimEnd()}…`;
}
