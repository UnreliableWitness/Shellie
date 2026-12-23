import { useEffect, useState } from 'react';
import type { BotsView, BotTeam } from '../../../shared/botView';
import { api } from '../../api';
import { createProjectViewStore } from '../../hooks/createProjectViewStore';
import { activeConnection, useStore } from '../../store';
import { trackerWords, type TrackerWords } from './botWords';

/**
 * Bots belong to a project (a connection): one view per project for every mounted consumer of it (the project page's
 * band and the bot screens), with one `bot:get` per change however many components show it.
 */
const useBotView = createProjectViewStore<BotsView>({
  get: 'bot:get',
  // A sync can bring a colleague's proposals and answers: the brain changed, so the view may have.
  changed: ['bot:changed', 'brain:changed'],
  onFirstConsumer: (patch) => {
    const offs = [
      api().on('bot:progress', (p) =>
        patch(p.project, (view) => {
          const now = view.running;
          if (!now || now.step === p.step) return view;
          if (p.runId !== null && now.runId !== null && p.runId !== now.runId)
            return view;
          return { ...view, running: { ...now, step: p.step } };
        }),
      ),
      // Only while a page follows the build (`build:log`).
      api().on('build:line', (p) =>
        patch(p.project, (view) => ({
          ...view,
          builds: view.builds.map((b) =>
            b.id === p.buildId ? { ...b, doing: p.doing } : b,
          ),
        })),
      ),
    ];
    return () => offs.forEach((off) => off());
  },
});

/**
 * What the bot screens call the active project's tracker and its items: "GitHub" and "issue" for a GitHub
 * project, "Azure DevOps" and "work item" otherwise.
 */
export function useTrackerWords(): TrackerWords {
  const github = useStore((s) => activeConnection(s)?.provider === 'github');
  return trackerWords(github ? { provider: 'github' } : null);
}

/** The project the shell shows: the one whose bots the screens show. */
const useBotProject = (): string | null =>
  useStore((s) => activeConnection(s)?.id ?? null);

/**
 * Everything the bot screens show for one project: the active one, or `of` (null: none, so nothing is asked). Fetched on mount and again on
 * `bot:changed`; the step of a running run or a followed build arrives by itself (`bot:progress`, `build:line`). `view` is null while loading, when the first load failed
 * (`failed`), and when there is no project; `retry` loads again. `project` is the one the view is of.
 */
export function useBotsState(of?: string | null): {
  view: BotsView | null;
  failed: boolean;
  retry: () => void;
  project: string | null;
} {
  const active = useBotProject();
  const project = of === undefined ? active : of;
  return { ...useBotView(project), project };
}

/** The view alone; null while loading, when it could not be loaded, or without a project. */
export function useBots(of?: string | null): BotsView | null {
  return useBotsState(of).view;
}

/** How often what colleagues' computers did is asked of Azure DevOps while a screen shows it. */
const TEAM_EVERY_MS = 60_000;

/**
 * What every computer's bots did, from Azure DevOps: asked on mount, after a change on this computer and every
 * minute, while the window is seen: a hidden one asks when it shows again. `failed` when Azure DevOps could not be asked; what was shown before stays.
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
    let missed = false;
    const load = () => {
      missed = document.visibilityState === 'hidden';
      if (missed) return;
      void api()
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
    };
    const shown = () => {
      if (missed) load();
    };
    load();
    const every = setInterval(load, TEAM_EVERY_MS);
    document.addEventListener('visibilitychange', shown);
    const off = api().on('bot:changed', () => {
      clearTimeout(timer);
      timer = setTimeout(load, 1500);
    });
    return () => {
      live = false;
      clearInterval(every);
      document.removeEventListener('visibilitychange', shown);
      clearTimeout(timer);
      off();
    };
  }, [project]);
  return state.project === project
    ? { team: state.team, failed: state.failed }
    : { team: null, failed: false };
}
