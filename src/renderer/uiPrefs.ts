import { local } from './localStorage';

type UiPrefs = { navCollapsed: boolean; focus: boolean };
const KEY: Record<keyof UiPrefs, string> = {
  navCollapsed: 'shellie.ui.navCollapsed',
  focus: 'shellie.ui.focus',
};

/** A stored true/false; false when absent or unreadable. */
export const readFlag = (
  key: string,
  storage: Storage | undefined,
): boolean => {
  try {
    return storage?.getItem(key) === 'true';
  } catch {
    return false;
  }
};

export const writeFlag = (
  key: string,
  value: boolean,
  storage: Storage | undefined,
): void => {
  try {
    storage?.setItem(key, String(value));
  } catch {
    /* preferences are best effort */
  }
};

export function readPrefs(storage: Storage | undefined = local()): UiPrefs {
  return {
    navCollapsed: readFlag(KEY.navCollapsed, storage),
    focus: readFlag(KEY.focus, storage),
  };
}

export function writePref<K extends keyof UiPrefs>(
  key: K,
  value: UiPrefs[K],
  storage: Storage | undefined = local(),
): void {
  writeFlag(KEY[key], value, storage);
}

const NAV_WIDTH_KEY = 'shellie.ui.navWidth';
export const NAV_WIDTH = { min: 160, max: 480, default: 240 };

/** A whole pixel width inside the nav's range; the default for anything not a number. */
export const clampNavWidth = (px: number): number =>
  Number.isFinite(px)
    ? Math.min(NAV_WIDTH.max, Math.max(NAV_WIDTH.min, Math.round(px)))
    : NAV_WIDTH.default;

/** The left nav's stored width (#160); 240 when absent or unreadable. */
export function readNavWidth(storage: Storage | undefined = local()): number {
  try {
    const raw = storage?.getItem(NAV_WIDTH_KEY);
    return raw ? clampNavWidth(Number(raw)) : NAV_WIDTH.default;
  } catch {
    return NAV_WIDTH.default;
  }
}

export function writeNavWidth(
  px: number,
  storage: Storage | undefined = local(),
): void {
  try {
    storage?.setItem(NAV_WIDTH_KEY, String(clampNavWidth(px)));
  } catch {
    /* preferences are best effort */
  }
}

export type SprintChoice = { id: string; team?: string };
const sprintKey = (connectionId: string) => `shellie.ui.sprint.${connectionId}`;

/** The sprint last picked on the Sprint page of this connection (#165); null when absent or unreadable. */
export function readSprintChoice(
  connectionId: string,
  storage: Storage | undefined = local(),
): SprintChoice | null {
  try {
    const raw = storage?.getItem(sprintKey(connectionId));
    const v: unknown = raw ? JSON.parse(raw) : null;
    if (typeof v !== 'object' || v === null) return null;
    const { id, team } = v as Record<string, unknown>;
    if (typeof id !== 'string') return null;
    if (team === undefined) return { id };
    return typeof team === 'string' ? { id, team } : null;
  } catch {
    return null;
  }
}

/** Stores the picked sprint; null forgets it so the page follows the current sprint. */
export function writeSprintChoice(
  connectionId: string,
  choice: SprintChoice | null,
  storage: Storage | undefined = local(),
): void {
  try {
    if (choice)
      storage?.setItem(
        sprintKey(connectionId),
        JSON.stringify({
          id: choice.id,
          ...(choice.team && { team: choice.team }),
        }),
      );
    else storage?.removeItem(sprintKey(connectionId));
  } catch {
    /* preferences are best effort */
  }
}

const liveKey = (connectionId: string) =>
  `shellie.ui.liveEnvironment.${connectionId}`;

/** The environment last looked at in the live view of this connection, by its slug. */
export function readLiveEnvironment(
  connectionId: string,
  storage: Storage | undefined = local(),
): string | null {
  try {
    return storage?.getItem(liveKey(connectionId)) ?? null;
  } catch {
    return null;
  }
}

export function writeLiveEnvironment(
  connectionId: string,
  slug: string,
  storage: Storage | undefined = local(),
): void {
  try {
    storage?.setItem(liveKey(connectionId), slug);
  } catch {
    /* preferences are best effort */
  }
}

/** What the Sprint page's header narrows its list to; an empty part leaves the list open. */
export type SprintFilter = {
  query: string;
  states: string[];
  assignees: string[];
};
export const NO_SPRINT_FILTER: SprintFilter = {
  query: '',
  states: [],
  assignees: [],
};
const sprintFilterKey = (connectionId: string) =>
  `shellie.ui.sprintFilter.${connectionId}`;

/** The filters last set on the Sprint page of this connection; a part that is absent or unreadable is open. */
export function readSprintFilter(
  connectionId: string,
  storage: Storage | undefined = local(),
): SprintFilter {
  try {
    const raw = storage?.getItem(sprintFilterKey(connectionId));
    const v = (raw ? JSON.parse(raw) : null) as Record<string, unknown> | null;
    /** v1.220.0 stored one value per part, as `state` and `assignee`. */
    const list = (part: unknown, single: unknown) =>
      (Array.isArray(part) ? part : [single]).filter(
        (x): x is string => typeof x === 'string' && x !== '',
      );
    return {
      query: typeof v?.query === 'string' ? v.query : '',
      states: list(v?.states, v?.state),
      assignees: list(v?.assignees, v?.assignee),
    };
  } catch {
    return NO_SPRINT_FILTER;
  }
}

/** Stores the Sprint page's filters; all open forgets them. */
export function writeSprintFilter(
  connectionId: string,
  filter: SprintFilter,
  storage: Storage | undefined = local(),
): void {
  try {
    if (filter.query || filter.states.length || filter.assignees.length)
      storage?.setItem(sprintFilterKey(connectionId), JSON.stringify(filter));
    else storage?.removeItem(sprintFilterKey(connectionId));
  } catch {
    /* preferences are best effort */
  }
}

const waysOffKey = (connectionId: string) =>
  `shellie.ui.waysOff.${connectionId}`;

/** Whether the last Finish in this project left "Learn from how I worked" unticked; on until then. */
export function readWaysOff(
  connectionId: string,
  storage: Storage | undefined = local(),
): boolean {
  return readFlag(waysOffKey(connectionId), storage);
}

export function writeWaysOff(
  connectionId: string,
  off: boolean,
  storage: Storage | undefined = local(),
): void {
  writeFlag(waysOffKey(connectionId), off, storage);
}

const prKey = (repoId: string) => `shellie.ui.pr.${repoId}`;
const pushKey = (repoId: string) => `shellie.ui.push.${repoId}`;

/** Whether the last Finish of this repo asked for a pull request; false until then. */
export function readPrChoice(
  repoId: string,
  storage: Storage | undefined = local(),
): boolean {
  return readFlag(prKey(repoId), storage);
}

export function writePrChoice(
  repoId: string,
  value: boolean,
  storage: Storage | undefined = local(),
): void {
  writeFlag(prKey(repoId), value, storage);
}

/** Whether the last Finish of this repo (without pull requests) pushed its branch; false until then. */
export function readPushChoice(
  repoId: string,
  storage: Storage | undefined = local(),
): boolean {
  return readFlag(pushKey(repoId), storage);
}

export function writePushChoice(
  repoId: string,
  value: boolean,
  storage: Storage | undefined = local(),
): void {
  writeFlag(pushKey(repoId), value, storage);
}

const WEEK_AS_WORKED_KEY = 'shellie.ui.week.asWorked';

/** Whether the Week page shows a day's cards as worked (one per stretch) instead of one per task; false until chosen. */
export function readWeekAsWorked(
  storage: Storage | undefined = local(),
): boolean {
  return readFlag(WEEK_AS_WORKED_KEY, storage);
}

export function writeWeekAsWorked(
  value: boolean,
  storage: Storage | undefined = local(),
): void {
  writeFlag(WEEK_AS_WORKED_KEY, value, storage);
}
