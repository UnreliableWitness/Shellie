import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import type { BotsView, BotTeam } from '../../../shared/botView';
import { api } from '../../api';
import { activeConnection, useStore } from '../../store';

/** Bursts of `bot:changed` collapse into one refetch. */
const DEBOUNCE_MS = 100;

type State = { view: BotsView | null; failed: boolean };
const EMPTY: State = { view: null, failed: false };

/**
 * Bots belong to a project (a connection): one view per project for every mounted consumer of it (the project page's
 * band and the bot screens), with one `bot:get` per change however many components show it. A project's view is
 * dropped when its last consumer unmounts, so nothing of it lingers after the active project changes.
 */
type Entry = {
  state: State;
  subs: Set<() => void>;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped when the last consumer leaves: an answer from before is dropped. */
  gen: number;
  asked: number;
  shown: number;
  loading: number;
};
const entries = new Map<string, Entry>();
/** The one `bot:changed` listener, while any project has a consumer. */
let off: (() => void) | null = null;
let offStep: (() => void) | null = null;
let offBrain: (() => void) | null = null;

const entryOf = (project: string): Entry => {
  let e = entries.get(project);
  if (!e) {
    e = {
      state: EMPTY,
      subs: new Set(),
      timer: undefined,
      gen: 0,
      asked: 0,
      shown: 0,
      loading: 0,
    };
    entries.set(project, e);
  }
  return e;
};

const set = (e: Entry, next: State) => {
  e.state = next;
  for (const f of e.subs) f();
};

const load = (project: string) => {
  const e = entryOf(project);
  const g = e.gen;
  const n = ++e.asked;
  e.loading++;
  api()
    .invoke('bot:get', project)
    .then(
      (view) => {
        // An answer older than one already shown is ignored.
        if (g !== e.gen || n < e.shown) return;
        e.shown = n;
        set(e, { view, failed: false });
      },
      () => {
        // A failed refetch keeps what was shown; a failed first load says so.
        if (g === e.gen && !e.state.view) set(e, { view: null, failed: true });
      },
    )
    .finally(() => {
      if (g === e.gen) e.loading--;
    });
};

const subscribeTo =
  (project: string) =>
  (fn: () => void): (() => void) => {
    const e = entryOf(project);
    e.subs.add(fn);
    off ??= api().on('bot:changed', () => {
      for (const [id, x] of entries) {
        if (x.subs.size === 0) continue;
        clearTimeout(x.timer);
        // Always a new fetch: one under way may answer with a view from before the change.
        x.timer = setTimeout(() => load(id), DEBOUNCE_MS);
      }
    });
    // A sync can bring a colleague's proposals and answers: the brain changed, so the view may have.
    offBrain ??= api().on('brain:changed', () => {
      for (const [id, x] of entries) {
        if (x.subs.size === 0) continue;
        clearTimeout(x.timer);
        x.timer = setTimeout(() => load(id), DEBOUNCE_MS);
      }
    });
    offStep ??= api().on('bot:progress', (p) => {
      const x = entries.get(p.project);
      const now = x?.state.view?.running;
      if (!x || !x.state.view || !now || now.step === p.step) return;
      if (p.runId !== null && now.runId !== null && p.runId !== now.runId)
        return;
      set(x, {
        ...x.state,
        view: { ...x.state.view, running: { ...now, step: p.step } },
      });
    });
    // A screen that mounts shows fresh numbers; screens that mount together share one call.
    if (e.loading === 0) load(project);
    return () => {
      e.subs.delete(fn);
      if (e.subs.size > 0) return;
      clearTimeout(e.timer);
      e.gen++;
      entries.delete(project);
      if (entries.size === 0) {
        off?.();
        off = null;
        offStep?.();
        offStep = null;
        offBrain?.();
        offBrain = null;
      }
    };
  };

const noProject = (): (() => void) => () => undefined;
const empty = (): State => EMPTY;

/**
 * What the bot screens call the active project's tracker and its items: "GitHub" and "issue" for a GitHub
 * project, "Azure DevOps" and "work item" otherwise.
 */
export function useTrackerWords(): {
  tracker: string;
  item: string;
  items: string;
} {
  const github = useStore((s) => activeConnection(s)?.provider === 'github');
  return github
    ? { tracker: 'GitHub', item: 'issue', items: 'issues' }
    : { tracker: 'Azure DevOps', item: 'work item', items: 'work items' };
}

/** The project the shell shows: the one whose bots the screens show. */
const useBotProject = (): string | null =>
  useStore((s) => activeConnection(s)?.id ?? null);

/**
 * Everything the bot screens show for one project: the active one, or `of`. Fetched on mount and again on
 * `bot:changed`; the step of a running run arrives by itself (`bot:progress`). `view` is null while loading, when the first load failed
 * (`failed`), and when there is no project; `retry` loads again. `project` is the one the view is of.
 */
export function useBotsState(of?: string): {
  view: BotsView | null;
  failed: boolean;
  retry: () => void;
  project: string | null;
} {
  const active = useBotProject();
  const project = of ?? active;
  const asked = project;
  const subscribe = useMemo(
    () => (asked === null ? noProject : subscribeTo(asked)),
    [asked],
  );
  const current = useCallback(
    () => (asked === null ? EMPTY : (entries.get(asked)?.state ?? EMPTY)),
    [asked],
  );
  const s = useSyncExternalStore(subscribe, asked === null ? empty : current);
  const retry = useCallback(() => {
    if (asked === null) return;
    set(entryOf(asked), EMPTY);
    load(asked);
  }, [asked]);
  return { ...s, retry, project };
}

/** The view alone; null while loading, when it could not be loaded, or without a project. */
export function useBots(of?: string): BotsView | null {
  return useBotsState(of).view;
}

/** How often what colleagues' computers did is asked of Azure DevOps while a screen shows it. */
const TEAM_EVERY_MS = 60_000;

/**
 * What every computer's bots did, from Azure DevOps: asked on mount, after a change on this computer and every
 * minute. `failed` when Azure DevOps could not be asked; what was shown before stays.
 */
export function useBotTeam(project: string | null): {
  team: BotTeam | null;
  failed: boolean;
} {
  const [state, setState] = useState<{
    project: string | null;
    team: BotTeam | null;
    failed: boolean;
  }>({ project, team: null, failed: false });
  useEffect(() => {
    if (project === null) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api()
        .invoke('bot:team', project)
        .then(
          (team) => live && setState({ project, team, failed: false }),
          () =>
            live &&
            setState((s) => ({
              project,
              team: s.project === project ? s.team : null,
              failed: true,
            })),
        );
    void load();
    const every = setInterval(() => void load(), TEAM_EVERY_MS);
    const off = api().on('bot:changed', () => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 1500);
    });
    return () => {
      live = false;
      clearInterval(every);
      clearTimeout(timer);
      off();
    };
  }, [project]);
  return state.project === project
    ? { team: state.team, failed: state.failed }
    : { team: null, failed: false };
}
