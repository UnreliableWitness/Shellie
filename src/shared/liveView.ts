/**
 * The live view of a project (`docs/superpowers/specs/2026-12-29-live-view-design.md`): the facts main reads for it. How
 * it looks is the window's (`src/renderer/live/`). Nothing of it is stored, and nothing of it leaves the computer.
 */

export const LIVE = {
  /** How far back it can be played. */
  days: 5,
  /** What the calendar shows. */
  weeks: 12,
  files: 12_000,
  lines: 1_000_000,
  fileBytes: 400_000,
  repos: 6,
  pages: 3,
  /** The files of a branch that are drawn with their lines. */
  lifted: 16,
  /** A longer file is left out: a line's number has no more room. */
  fileLines: 200_000,
  /** What a page of a bot holds at most. */
  pageLines: 110,
} as const;

/** What a line is, for its colour: the third byte of its mark. */
export const LINE_KIND = { plain: 0, comment: 1, import: 2, head: 4 } as const;

/** Who did it. Colleagues are never told apart. */
export type LiveWho = 'you' | 'colleagues' | 'bots';

export type LiveChange = {
  /** The start of the commit's hash. */
  id: string;
  /** Seconds since 1970, as every time here. */
  at: number;
  who: LiveWho;
  title: string;
  pull: number | null;
  /** The places in `LiveRepo.files` of what it changed; only for changes of the last `LIVE.days`. */
  files: number[];
};

export type LiveRepo = {
  id: string;
  name: string;
  commit: string;
  /** Each file with its number of lines. */
  files: [path: string, lines: number][];
  /** Four bytes for every line of every file, in their order: indent, length, kind, 0. */
  marks: Uint8Array;
  /** On the default branch, oldest first. */
  changes: LiveChange[];
  /** Oldest first: those of the last `LIVE.days`, or the newest one. */
  tags: { name: string; at: number }[];
};

export type LivePull = {
  repoId: string;
  id: number;
  title: string;
  who: LiveWho;
  opened: number;
  /** Null while it is open. */
  ended: number | null;
  merged: boolean;
};

export type LiveFacts = {
  /** Changes when anything of the code or the tracker's part did. */
  stamp: string;
  project: string;
  readAt: number;
  repos: LiveRepo[];
  pulls: LivePull[];
  /** Checks that failed; the trackers tell of no others. */
  failed: { at: number; name: string }[];
  /** What is not on it, each a sentence. */
  missing: string[];
};

export type LivePage = {
  path: string;
  isNew: boolean;
  /** `n`: the line's number in the file, 0 for a gap. */
  lines: { n: number; text: string; changed: boolean }[];
};

/** What a task's worktree has that the default branch did not when it began. */
export type LiveBranch = {
  key: string;
  taskId: string;
  repoId: string;
  title: string;
  who: 'you' | 'bot';
  /** Its pull request waits. */
  waiting: boolean;
  /** A bot builds in it at this moment. */
  building: boolean;
  files: {
    path: string;
    /** The first line and how many, from 0; empty for a file that was deleted. */
    changed: [from: number, count: number][];
    /** The file as the branch has it, as in `LiveRepo.marks`; null for a deleted one and for those past `LIVE.lifted`. */
    marks: Uint8Array | null;
  }[];
  pages: LivePage[];
};
