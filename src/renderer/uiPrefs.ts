import { asRecord } from '../shared/guards';
import { readJson, readText, writeStored } from './localStorage';

type UiPrefs = { navCollapsed: boolean; focus: boolean };
const KEY: Record<keyof UiPrefs, string> = {
  navCollapsed: 'shellie.ui.navCollapsed',
  focus: 'shellie.ui.focus',
};

/** A stored true/false; false when absent or unreadable. */
export const readFlag = (key: string): boolean => readText(key) === 'true';

export const writeFlag = (key: string, value: boolean): void =>
  writeStored(key, String(value));

export function readPrefs(): UiPrefs {
  return {
    navCollapsed: readFlag(KEY.navCollapsed),
    focus: readFlag(KEY.focus),
  };
}

export function writePref<K extends keyof UiPrefs>(
  key: K,
  value: UiPrefs[K],
): void {
  writeFlag(KEY[key], value);
}

const NAV_WIDTH_KEY = 'shellie.ui.navWidth';
export const NAV_WIDTH = { min: 160, max: 480, default: 240 };

/** A whole pixel width inside the nav's range; the default for anything not a number. */
export const clampNavWidth = (px: number): number =>
  Number.isFinite(px)
    ? Math.min(NAV_WIDTH.max, Math.max(NAV_WIDTH.min, Math.round(px)))
    : NAV_WIDTH.default;

/** The left nav's stored width (#160); 240 when absent or unreadable. */
export function readNavWidth(): number {
  const raw = readText(NAV_WIDTH_KEY);
  return raw ? clampNavWidth(Number(raw)) : NAV_WIDTH.default;
}

export function writeNavWidth(px: number): void {
  writeStored(NAV_WIDTH_KEY, String(clampNavWidth(px)));
}

export type SprintChoice = { id: string; team?: string };
const sprintKey = (connectionId: string) => `shellie.ui.sprint.${connectionId}`;

/** The sprint last picked on the Sprint page of this connection (#165); null when absent or unreadable. */
export function readSprintChoice(connectionId: string): SprintChoice | null {
  const { id, team } = asRecord(readJson(sprintKey(connectionId))) ?? {};
  if (typeof id !== 'string') return null;
  if (team === undefined) return { id };
  return typeof team === 'string' ? { id, team } : null;
}

/** Stores the picked sprint; null forgets it so the page follows the current sprint. */
export function writeSprintChoice(
  connectionId: string,
  choice: SprintChoice | null,
): void {
  writeStored(
    sprintKey(connectionId),
    choice &&
      JSON.stringify({
        id: choice.id,
        ...(choice.team && { team: choice.team }),
      }),
  );
}

const liveKey = (connectionId: string) =>
  `shellie.ui.liveEnvironment.${connectionId}`;

/** The environment last looked at in the live view of this connection, by its slug. */
export function readLiveEnvironment(connectionId: string): string | null {
  return readText(liveKey(connectionId));
}

export function writeLiveEnvironment(connectionId: string, slug: string): void {
  writeStored(liveKey(connectionId), slug);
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
export function readSprintFilter(connectionId: string): SprintFilter {
  const v = asRecord(readJson(sprintFilterKey(connectionId)));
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
}

/** Stores the Sprint page's filters; all open forgets them. */
export function writeSprintFilter(
  connectionId: string,
  filter: SprintFilter,
): void {
  const open =
    !filter.query && !filter.states.length && !filter.assignees.length;
  writeStored(
    sprintFilterKey(connectionId),
    open ? null : JSON.stringify(filter),
  );
}

const waysOffKey = (connectionId: string) =>
  `shellie.ui.waysOff.${connectionId}`;

/** Whether the last Finish in this project left "Learn from how I worked" unticked; on until then. */
export function readWaysOff(connectionId: string): boolean {
  return readFlag(waysOffKey(connectionId));
}

export function writeWaysOff(connectionId: string, off: boolean): void {
  writeFlag(waysOffKey(connectionId), off);
}

const prKey = (repoId: string) => `shellie.ui.pr.${repoId}`;
const pushKey = (repoId: string) => `shellie.ui.push.${repoId}`;

/** Whether the last Finish of this repo asked for a pull request; false until then. */
export function readPrChoice(repoId: string): boolean {
  return readFlag(prKey(repoId));
}

export function writePrChoice(repoId: string, value: boolean): void {
  writeFlag(prKey(repoId), value);
}

/** Whether the last Finish of this repo (without pull requests) pushed its branch; false until then. */
export function readPushChoice(repoId: string): boolean {
  return readFlag(pushKey(repoId));
}

export function writePushChoice(repoId: string, value: boolean): void {
  writeFlag(pushKey(repoId), value);
}

const WEEK_AS_WORKED_KEY = 'shellie.ui.week.asWorked';

/** Whether the Week page shows a day's cards as worked (one per stretch) instead of one per task; false until chosen. */
export function readWeekAsWorked(): boolean {
  return readFlag(WEEK_AS_WORKED_KEY);
}

export function writeWeekAsWorked(value: boolean): void {
  writeFlag(WEEK_AS_WORKED_KEY, value);
}
