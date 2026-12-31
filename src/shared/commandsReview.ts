/**
 * The yes per computer, as the window shows it: the commands of a repository's page in the project that wait here, and
 * the sentence that says so.
 */
import type { PageSettings } from './projectPages';
import type { PageCommands } from './repoConfig';

/**
 * The commands a Review shows. A field this computer overrides (Settings › Repository) is left out: its key is absent,
 * so nobody accepts what they did not see. `null`: the page does not set the field.
 */
export type ShownCommands = Partial<PageCommands>;

export type CommandsReview = {
  /** The repository's name on this computer. */
  name: string;
  /** `never`: nothing of this page was accepted here yet, so there is no old side. */
  state: 'waiting' | 'never';
  /** What was accepted here (`waiting`; a field nobody accepted is absent); null for `never`. */
  old: ShownCommands | null;
  /** The page's commands: what Accept accepts. */
  next: ShownCommands;
  /** A yes also lets the repository's own agent packages (`apm.yml`) be installed. */
  packages?: boolean;
};

/** What an accept answers; `note`: what is left to do by hand in tasks that are already open. */
export type AcceptResult =
  | { ok: true; note?: string }
  | { ok: false; reason: string };

/** Why an accept was refused: the page no longer says what the person saw. */
export const CHANGED_AGAIN =
  "The project's commands changed again. Look again.";

/** The one sentence on the project report, New task and the repository's card; a Review button always follows it. */
export const commandsWaitSentence = (
  name: string,
  state: CommandsReview['state'],
): string =>
  state === 'waiting'
    ? `${name}'s commands changed.`
    : `${name}'s commands wait for you.`;

/**
 * The line on a task's page, from what runs here while the page's commands wait: nothing of the page (`never`), or
 * what was accepted before, where a field the page sets and nobody accepted ran Shellie's default setup or installed
 * no agent packages. A Review button follows it.
 */
export const taskWaitSentence = (r: CommandsReview): string => {
  if (r.state === 'never')
    return `${r.name}'s commands wait for someone to accept them in Shellie.`;
  const old = r.old ?? {};
  /** The page sets the field (shown, not overridden) and nothing of it was accepted here. */
  const unaccepted = (k: 'setup' | 'apm') =>
    r.next[k] !== undefined &&
    r.next[k] !== null &&
    (old[k] === undefined || old[k] === null);
  const said = [
    ...(unaccepted('setup') ? ["Its setup was Shellie's default."] : []),
    ...(unaccepted('apm') ? ['No agent packages were installed.'] : []),
  ];
  return `${r.name}'s commands changed. ${
    said.length ? said.join(' ') : 'This task uses the ones accepted before.'
  }`;
};

/** A repository's settings on its card: the page's, and what its `.shellie.yml` on this computer says beside them. */
export type RepositorySettings = {
  /** The page's settings; null when it has none (`.shellie.yml` is read). */
  page: PageSettings | null;
  file:
    | { state: 'none' }
    /** It does not parse: why. */
    | { state: 'broken'; error: string }
    /** The fields the file sets, as the page would hold them. */
    | { state: 'found'; settings: PageSettings };
  /** The fields that differ between the file and a page with settings. */
  differs: (keyof PageSettings)[];
  /** The fields this computer sets for itself (Settings › Repository): the project's value does not count here. */
  here: (keyof PageSettings)[];
};

/** After an accept: the open tasks that were set up without the commands, and what to do there. */
export const setupByHandSentence = (
  tasks: readonly { name: string; setupTab: boolean }[],
): string | null => {
  if (tasks.length === 0) return null;
  const all = tasks.map((t) => t.name);
  const names =
    all.length <= 3
      ? all.join(', ')
      : `${all.slice(0, 3).join(', ')} and ${all.length - 3} more`;
  // A task where nothing ran has no Setup tab to restart.
  const tabs = tasks.filter((t) => t.setupTab).length;
  const restart =
    tabs === 0
      ? ''
      : tabs === tasks.length
        ? 'restart the Setup tab, or '
        : 'restart the Setup tab where there is one, or ';
  return `Setup did not run in ${tasks.length === 1 ? 'a task that is' : 'tasks that are'} already open: ${names}. Run it there by hand: ${restart}ask the agent to run shellie run setup.`;
};
