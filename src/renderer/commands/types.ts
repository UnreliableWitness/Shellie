/** Where a command shows in the palette. */
type CommandGroup = 'task' | 'goto' | 'tasks' | 'app' | 'settings';

export const GROUP_TITLE: Record<CommandGroup, string> = {
  task: 'This task',
  goto: 'Go to',
  tasks: 'Tasks',
  app: 'App',
  settings: 'Settings',
};

export const GROUP_ORDER: CommandGroup[] = [
  'task',
  'goto',
  'tasks',
  'app',
  'settings',
];

/**
 * A key with the platform's mod key (Cmd on macOS, Ctrl elsewhere); Alt is never part of one.
 * `code` is `KeyboardEvent.code`, so a digit is the physical key (AZERTY's top row types & é " and so on);
 * `Digit3` also takes `Numpad3`.
 */
export type Shortcut = { code: string; shift?: boolean };

/**
 * One thing the app can do or one place it can go: a row in the palette, and its shortcut when it has one.
 * The id is sent with telemetry, so it is a fixed string or ends in an index: never a task, project, repo, brain
 * or file name.
 */
export type Command = {
  id: string;
  title: string;
  group: CommandGroup;
  shortcut?: Shortcut;
  /** Everyday words that also find it. */
  keywords?: string[];
  /** Only listed when the query names it, so that the list stays short. */
  onlyAsked?: boolean;
  /** Only listed when its whole title is typed: a page that is being tried, for who was told of it. */
  whole?: boolean;
  /** A quiet word at the right of the row, such as "3 files". */
  note?: string;
  /** `accent` for a note that says something waits for the user. */
  noteTone?: 'accent';
  /** Sorts after the rest of its group, whoever offers it: the ways out of a task (Finish, Discard). */
  last?: boolean;
  /** It destroys something (Discard task): the menu and the palette show it in the danger colour. */
  danger?: boolean;
  /** Its key is left to a terminal that has the focus (Ctrl+L clears a shell). */
  notInTerminal?: boolean;
  run(): void;
};
