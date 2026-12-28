import { BOT_JOB_MAX, BOT_NAME_MAX, type BotText } from './botAsk';
import {
  BOT_READS,
  BOT_STARTS,
  BOT_TAGS_MAX,
  BOT_WRITES,
  checkBlocks,
  type BotBlocks,
  type BotRead,
  type BotStart,
  type BotWrite,
} from './bots';

/** A part a bot of one start always has, may have, or cannot have. */
export type MenuFit = 'always' | 'may' | 'no';
/** What a custom bot may write: the menu's own (`proposal` and `question` are the Brain keeper's). */
export type MenuWrite = (typeof BOT_WRITES)[number];

/**
 * The menu per start: which reads and writes go with it. `checkBlocks` is the judge of a page; this is the same
 * rules as data, so a form can show what is possible before anything is refused (the two are tested against each
 * other over every combination).
 */
const MENU: Record<
  BotStart,
  { reads: Record<BotRead, MenuFit>; writes: Record<MenuWrite, MenuFit> }
> = {
  'new-work-item': {
    reads: {
      'work-items': 'always',
      brain: 'may',
      repos: 'may',
      'pull-requests': 'no',
      'build-log': 'no',
      wiki: 'no',
    },
    writes: {
      comment: 'may',
      tags: 'may',
      'pr-comment': 'no',
      fix: 'no',
      wiki: 'no',
    },
  },
  'closed-work-item': {
    reads: {
      'work-items': 'always',
      brain: 'may',
      repos: 'may',
      'pull-requests': 'may',
      'build-log': 'no',
      wiki: 'no',
    },
    writes: {
      comment: 'may',
      tags: 'may',
      'pr-comment': 'no',
      fix: 'no',
      wiki: 'no',
    },
  },
  'pull-request': {
    reads: {
      'pull-requests': 'always',
      brain: 'may',
      repos: 'may',
      'work-items': 'may',
      'build-log': 'no',
      wiki: 'no',
    },
    writes: {
      'pr-comment': 'always',
      comment: 'no',
      tags: 'no',
      fix: 'no',
      wiki: 'no',
    },
  },
  'merged-pull-request': {
    reads: {
      'pull-requests': 'always',
      wiki: 'always',
      brain: 'may',
      repos: 'may',
      'work-items': 'may',
      'build-log': 'no',
    },
    writes: {
      wiki: 'always',
      comment: 'no',
      tags: 'no',
      'pr-comment': 'no',
      fix: 'no',
    },
  },
  'failed-build': {
    reads: {
      'build-log': 'always',
      repos: 'always',
      brain: 'may',
      'work-items': 'no',
      'pull-requests': 'no',
      wiki: 'no',
    },
    writes: {
      fix: 'always',
      comment: 'no',
      tags: 'no',
      'pr-comment': 'no',
      wiki: 'no',
    },
  },
  // The Implementer's alone, with what its kind fixes; no form offers it (`MENU_STARTS`).
  'triaged-work-item': {
    reads: {
      'work-items': 'always',
      brain: 'may',
      repos: 'may',
      'pull-requests': 'no',
      'build-log': 'no',
      wiki: 'no',
    },
    writes: {
      comment: 'may',
      tags: 'may',
      'pr-comment': 'no',
      fix: 'no',
      wiki: 'no',
    },
  },
  // The Security auditor's alone; no form offers it either. It writes findings, which are not on the menu.
  schedule: {
    reads: {
      repos: 'always',
      brain: 'may',
      'work-items': 'no',
      'pull-requests': 'no',
      'build-log': 'no',
      wiki: 'no',
    },
    writes: {
      comment: 'no',
      tags: 'no',
      'pr-comment': 'no',
      fix: 'no',
      wiki: 'no',
    },
  },
};

export const menuFor = (starts: BotStart) => MENU[starts];

/** The starts, reads and writes in the order a form lists them. */
export const MENU_STARTS: readonly BotStart[] = BOT_STARTS.filter(
  (s) => s !== 'triaged-work-item' && s !== 'schedule',
);
export const MENU_READS: readonly BotRead[] = BOT_READS;
export const MENU_WRITES: readonly MenuWrite[] = BOT_WRITES;

/** A start as a form offers it: its name, and when exactly a bot of it runs. */
export const START_MENU: Record<BotStart, { name: string; when: string }> = {
  'new-work-item': {
    name: 'A new work item',
    when: 'Once on every work item made after the bot was added.',
  },
  'closed-work-item': {
    name: 'A closed work item',
    when: 'Once on every work item closed after the bot was added.',
  },
  'pull-request': {
    name: 'A pull request',
    when: 'On an open pull request, and again on each new version of it, once nobody pushed for 10 minutes.',
  },
  'merged-pull-request': {
    name: 'A merged pull request',
    when: 'Once on every pull request merged after the bot was added.',
  },
  'failed-build': {
    name: 'A failed build',
    when: 'When a build of a main branch, or of a pull request by a member of the team, fails.',
  },
  'triaged-work-item': {
    name: 'A triaged work item',
    when: 'On each small, low-risk bug or task once it was triaged.',
  },
  schedule: {
    name: 'A schedule',
    when: 'Every day, week or month, on one part of the code at a time.',
  },
};

/** A read as a form offers it, for a bot of that start. */
export function readMenu(
  read: BotRead,
  starts: BotStart,
): { name: string; what: string } {
  const pr = starts === 'pull-request';
  const merged = starts === 'merged-pull-request';
  switch (read) {
    case 'brain':
      return {
        name: 'The brain',
        what: 'What the team knows and decided, to compare the work with.',
      };
    case 'repos':
      return {
        name: 'The code',
        what: merged
          ? 'The pull request’s repository, as it is after the merge.'
          : pr
            ? 'The pull request’s repository, as the pull request has it.'
            : starts === 'failed-build'
              ? 'The repository, at the commit the build ran on.'
              : 'The project’s repositories, as they are on their main branch.',
      };
    case 'work-items':
      return {
        name: 'Work items',
        what:
          pr || merged
            ? 'The work items the pull request is linked to.'
            : 'The work item, its comments and other work items.',
      };
    case 'pull-requests':
      return {
        name: 'Pull requests',
        what: merged
          ? 'The merged pull request: its title, description and what it changed.'
          : pr
            ? 'The pull request: its title, description and change.'
            : 'The merged pull requests linked to the work item.',
      };
    case 'build-log':
      return {
        name: 'The build log',
        what: 'The log of the steps that failed.',
      };
    case 'wiki':
      return {
        name: 'The wiki',
        what: 'The pages of the project’s wiki.',
      };
  }
}

/** A write as a form offers it. */
export const WRITE_MENU: Record<MenuWrite, { name: string; what: string }> = {
  comment: {
    name: 'A comment',
    what: 'One comment on the work item, in the name of whoever’s computer ran it.',
  },
  tags: {
    name: 'Tags',
    what: 'Tags of its own on the work item, from a list you name here.',
  },
  'pr-comment': {
    name: 'Comments on the pull request',
    what: 'One summary and up to ten comments on lines of the change. It never votes.',
  },
  wiki: {
    name: 'A change to the wiki',
    what: 'One change to one page of the project’s wiki, or one new page. The page’s history names the bot and the pull request.',
  },
  fix: {
    name: 'A fix that waits for you',
    what: 'A change to the code, kept as one commit on the computer that made it. A person pushes it or discards it.',
  },
};

/** Why a part cannot be chosen for a start, in a line; null when it can. */
export function whyNot(
  starts: BotStart,
  part: { read: BotRead } | { write: MenuWrite },
): string | null {
  const menu = MENU[starts];
  const fit = 'read' in part ? menu.reads[part.read] : menu.writes[part.write];
  if (fit !== 'no') return null;
  const key = 'read' in part ? part.read : part.write;
  switch (key) {
    case 'build-log':
    case 'fix':
      return 'Only for a bot that starts on a failed build';
    case 'pr-comment':
      return 'Only for a bot that starts on a pull request';
    case 'wiki':
      return 'Only for a bot that starts on a merged pull request';
    case 'pull-requests':
      return starts === 'new-work-item'
        ? 'A new work item has no merged pull requests yet'
        : 'A build is fixed from its log and the code';
    case 'work-items':
      return 'A build is fixed from its log and the code';
    default:
      if (starts === 'merged-pull-request')
        return 'A bot that starts on a merged pull request changes the wiki and nothing else';
      return starts === 'pull-request'
        ? 'A bot that starts on a pull request writes on it only'
        : 'A bot that starts on a failed build makes a fix and nothing else';
  }
}

/**
 * Blocks moved to a start: what that start always has is added, what it cannot have is dropped, and a bot left
 * without anything to write gets the first thing its start may write. The tags stay only with a bot that writes them.
 */
export function fitBlocks(blocks: BotBlocks, starts: BotStart): BotBlocks {
  const menu = MENU[starts];
  const reads = MENU_READS.filter(
    (r) =>
      menu.reads[r] === 'always' ||
      (menu.reads[r] === 'may' && blocks.reads.includes(r)),
  );
  let writes: BotWrite[] = MENU_WRITES.filter(
    (w) =>
      menu.writes[w] === 'always' ||
      (menu.writes[w] === 'may' && blocks.writes.includes(w)),
  );
  if (writes.length === 0)
    writes = MENU_WRITES.filter((w) => menu.writes[w] !== 'no').slice(0, 1);
  return {
    ...blocks,
    starts,
    reads,
    writes,
    tags: writes.includes('tags') ? blocks.tags : [],
  };
}

/** A tag as a person typed it, the way a bot's tag is written: lower case, dashes for what is between words. */
export const tagOf = (typed: string): string =>
  typed
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);

export { BOT_TAGS_MAX };

/** Where on a form a problem belongs. */
export type DraftField = 'name' | 'job' | 'writes' | 'tags' | 'blocks';

/** `empty`: nothing was filled in there yet, which a form need not say beside a field nobody touched. */
export type DraftProblem = { field: DraftField; why: string; empty?: boolean };

/**
 * What still keeps a bot that is being made from being added, a line per problem with the field it is about; empty
 * when it can be added. `id`: the id it would get; `taken`: the names of the project's bots.
 */
export function draftProblems(
  text: BotText,
  id: string,
  taken: readonly string[],
): DraftProblem[] {
  const out: DraftProblem[] = [];
  const plain = (n: string) => n.replace(/\s+/g, ' ').trim().toLowerCase();
  const name = plain(text.name);
  if (name === '')
    out.push({ field: 'name', why: 'Give the bot a name', empty: true });
  else if (text.name.trim().length > BOT_NAME_MAX)
    out.push({ field: 'name', why: 'The name is too long' });
  else if (taken.some((t) => plain(t) === name))
    out.push({
      field: 'name',
      why: `The project already has a bot called ${text.name.trim()}`,
    });
  if (text.job.trim() === '')
    out.push({
      field: 'job',
      why: 'Write what the bot should do',
      empty: true,
    });
  else if (text.job.length > BOT_JOB_MAX)
    out.push({ field: 'job', why: 'The job is too long' });
  if (text.blocks) {
    const b = text.blocks;
    if (b.writes.length === 0)
      out.push({ field: 'writes', why: 'Choose what the bot writes' });
    else if (b.writes.includes('tags') && b.tags.length === 0)
      out.push({ field: 'tags', why: 'Name the tags the bot may set' });
    else {
      const checked = checkBlocks(id, b);
      if (!checked.ok)
        out.push({
          field: /tag/i.test(checked.why) ? 'tags' : 'blocks',
          why: checked.why,
        });
    }
  }
  return out;
}
