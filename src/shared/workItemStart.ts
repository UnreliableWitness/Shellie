/** What starting a task changes on its work item. Pure: the caller reads the item and its states, and writes the plan. */

import type { StateCategory } from './tracker';
import type { TrackerProvider } from './trackers';
import type { StartSettings } from './types';

export type { StartSettings };
type StartCurrent = {
  type: string;
  state: string;
  assignedTo: string | null;
};
type StartPlan = {
  state: string | null;
  assignTo: string | null;
  detail: string;
};

const ARROW = String.fromCharCode(0x2192);

/** Whether two names, as a work item gives its assignee, are one user. */
export const isSameUser = (a: string | null, b: string | null): boolean =>
  a !== null && a.trim().toLowerCase() === b?.trim().toLowerCase();

/** The category of the state an item is in. A GitHub issue not on the board reads `Open`: it has not started. */
export function stateCategoryOf(
  state: string,
  states: { name: string; category: StateCategory | null }[],
  github: boolean,
): StateCategory | null {
  return (
    states.find((s) => s.name === state)?.category ??
    (github && state === 'Open' ? 'todo' : null)
  );
}

export function planStartUpdate(
  current: StartCurrent,
  states: { name: string; category: StateCategory | null }[],
  settings: StartSettings,
  user: string | null,
  provider: TrackerProvider,
): StartPlan {
  const github = provider === 'github';
  const category = stateCategoryOf(current.state, states, github);
  const assignTo =
    settings.assignToMe && user && !current.assignedTo ? user : null;
  let state: string | null = null;
  let note: string | null = null;
  if (settings.moveToInProgress) {
    if (category === 'todo') {
      const override = settings.stateOverrides[current.type];
      const target = github
        ? // Any board option but done may be chosen; else "In Progress" by name, else the first doing one.
          (override &&
            states.find((s) => s.name === override && s.category !== 'done')) ||
          states.find((s) => s.name.trim().toLowerCase() === 'in progress') ||
          states.find((s) => s.category === 'doing')
        : (override &&
            states.find(
              (s) => s.name === override && s.category === 'doing',
            )) ||
          states.find((s) => s.category === 'doing');
      if (target) state = target.name;
      else note = `No In Progress state for ${current.type}`;
    } else if (category === 'doing') note = 'Already in progress';
    else note = `No change (${current.state})`;
  }
  const parts: string[] = [];
  if (state) parts.push(`${current.state} ${ARROW} ${state}`);
  if (assignTo)
    parts.push(parts.length ? 'assigned to you' : 'Assigned to you');
  const detail = parts.length ? parts.join(', ') : (note ?? 'No change');
  return { state, assignTo, detail };
}
