import { useEffect, useRef, useState } from 'react';
import {
  FOLLOW_MS,
  LOG_LINES,
  type BuildAct,
  type BuildLog,
  type BuildView,
} from '../../../shared/buildView';
import type { BotCreature } from '../../../shared/bots';
import type { Task } from '../../../shared/types';
import { api } from '../../api';
import { BOT_TAB, useStore, useTaskConnectionId } from '../../store';
import { finishWaits, isGoing, isHandedOver } from './buildWords';
import { botError } from './useBotActions';
import { useBotsState } from './useBots';

type OfTask = Pick<Task, 'id' | 'repoId' | 'connectionId' | 'botBuild'>;

/**
 * The build a task was made for, while the task is still the bot's; everything null for any other task, of which
 * nothing is asked either. `reading`: the build is not read yet.
 */
export function useTaskBuild(
  task: OfTask,
  /** False for a page that is kept mounted out of sight. */
  visible = true,
): {
  project: string | null;
  /** The id of the build, also when it could not be read. */
  id: string | null;
  build: BuildView | null;
  /** The bot's name in its project. */
  bot: string;
  creature: BotCreature;
  reading: boolean;
  /** The build could not be read; `retry` reads again. */
  failed: boolean;
  retry: () => void;
  /** Finish waits for the bot. */
  waits: boolean;
} {
  const work = useStore((s) => s.botWork[task.id]);
  const own = useTaskConnectionId(task);
  const id = work?.buildId ?? task.botBuild ?? null;
  const project = id === null ? null : (work?.project ?? own);
  const { view, failed, retry } = useBotsState(visible ? project : null);
  const found = view?.builds.find((b) => b.id === id) ?? null;
  const build = found && !isHandedOver(found) ? found : null;
  const card = view?.bots.find((x) => x.bot.id === found?.bot);
  return {
    project,
    id,
    build,
    bot: card?.bot.name ?? 'Implementer',
    creature: card?.creature ?? 'jelly',
    reading: project !== null && view === null && !failed,
    failed,
    retry,
    waits: finishWaits(work, found),
  };
}

/** Keeps the lines of a build coming (`build:line`) while the page that shows them is there. */
export function useFollow(project: string, b: BuildView): void {
  const { id } = b;
  const isWorking = isGoing(b) && b.waits === null;
  useEffect(() => {
    if (!isWorking) return;
    const follow = (on: boolean) =>
      void api()
        .invoke('build:log', project, id, on)
        .catch(() => undefined);
    follow(true);
    const again = setInterval(() => follow(true), FOLLOW_MS / 2);
    return () => {
      clearInterval(again);
      follow(false);
    };
  }, [project, id, isWorking]);
}

/**
 * What the agent of the last step did, a line each; new lines are added while the build is followed. `log.of`
 * can be the agent before `of`, until that one has a line.
 */
export function useBuildLog(
  project: string,
  buildId: string,
  of: 'builder' | 'reviewer',
  /** Read again when this changes, as when another agent goes on. */
  stamp: string,
): { log: BuildLog | null; error: string | null } {
  const [log, setLog] = useState<BuildLog | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let isOther = false;
    const load = () =>
      void api()
        .invoke('build:log', project, buildId)
        .then(
          (l) => {
            if (!live) return;
            isOther = l.of !== null && l.of !== of;
            setLog(l);
            setError(null);
          },
          (e: unknown) => live && setError(botError(e)),
        );
    load();
    const off = api().on('build:line', (p) => {
      if (p.buildId !== buildId) return;
      // The lines there are of the agent before this one: a line of its own begins a new log.
      if (isOther) return load();
      setLog((l) =>
        l === null || l.lines.at(-1) === p.doing.says
          ? l
          : { ...l, lines: [...l.lines, p.doing.says].slice(-LOG_LINES) },
      );
    });
    return () => {
      live = false;
      off();
    };
  }, [project, buildId, of, stamp]);
  return { log, error };
}

/** The time now, told again every so often while `ticks`. */
export function useNow(ticks: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticks) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [ticks]);
  return now;
}

/** Where a button stands: a refusal is said there. */
export type ActPlace = 'top' | 'card';

export type BuildActs = {
  busy: BuildAct | null;
  refused: { place: ActPlace; why: string } | null;
  /** Let it go was pressed: the page asks first. */
  asking: boolean;
  press: (act: BuildAct, place: ActPlace) => void;
  confirmLetGo: () => void;
  cancelLetGo: () => void;
};

/**
 * What a person does with a build, one thing at a time. After one that went through, `focus` gets the focus, for the
 * button that had it is often gone; after one that was refused the button gets it back.
 */
export function useBuildActs(
  project: string,
  b: Pick<BuildView, 'id' | 'state' | 'waits' | 'canLetGo'> & {
    item: Pick<BuildView['item'], 'itemId'>;
  },
  focus: React.RefObject<HTMLElement | null>,
  onActed?: () => void,
): BuildActs {
  const [busy, setBusy] = useState<BuildAct | null>(null);
  const [refused, setRefused] = useState<BuildActs['refused']>(null);
  const [asking, setAsking] = useState(false);
  const [settled, setSettled] = useState<{ to: HTMLElement | null } | null>(
    null,
  );
  const isRunning = useRef(false);
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  useEffect(() => {
    if (settled)
      (settled.to?.isConnected ? settled.to : focus.current)?.focus();
  }, [settled, focus]);

  // What was refused, or asked, was about the build as it was.
  useEffect(() => setRefused(null), [b.state, b.waits?.why]);
  const isMoot = asking && !b.canLetGo;
  useEffect(() => {
    if (!isMoot) return;
    setAsking(false);
    // The question had the focus, and took it along.
    if (document.activeElement === document.body) setSettled({ to: null });
  }, [isMoot]);

  /** Runs the call; gives why it was refused, or null. */
  const call = async (act: BuildAct): Promise<string | null> => {
    const { notify, openTask, openTab } = useStore.getState();
    if (act === 'takeOver' || act === 'openTab') {
      const r = await api().invoke('build:takeOver', project, b.id);
      if (!r.ok) return r.reason;
      if (r.tabError !== null)
        notify(
          'warn',
          `The task is yours, but its terminal could not be opened: ${r.tabError}`,
        );
      else if (!r.goesOn)
        notify(
          'info',
          'The bot’s own session is not there any more, so the terminal starts a new one.',
        );
      if (r.note) notify('info', r.note);
      // Not when the person went to another page meanwhile.
      if (!isShown.current) return null;
      if (r.terminalId === null) openTask(r.taskId);
      else openTab(r.taskId, r.terminalId);
      return null;
    }
    if (act === 'letGo') {
      const r = await api().invoke('build:letGo', project, b.id);
      if (!r.ok) return r.reason;
      notify(
        'info',
        `The bot let go of #${b.item.itemId}.${
          r.removedLater
            ? ' Its task is removed a little later, by itself, if there is no work in it then.'
            : r.taskStays
              ? ' Its task stayed: there is work in it, or Shellie could not tell that there is none.'
              : ''
        }${r.note ? ` ${r.note}` : ''}`,
      );
      return null;
    }
    const r = await api().invoke(`build:${act}`, project, b.id);
    return r.ok ? null : r.reason;
  };

  const run = async (act: BuildAct, place: ActPlace) => {
    if (isRunning.current) return;
    isRunning.current = true;
    const pressed = document.activeElement as HTMLElement | null;
    setBusy(act);
    setRefused(null);
    const why = await call(act).catch(botError);
    isRunning.current = false;
    setBusy(null);
    setAsking(false);
    setRefused(why === null ? null : { place, why });
    // The bar that asked gives the focus back to its own button by itself.
    if (why === null || act !== 'letGo')
      setSettled({ to: why === null ? null : pressed });
    if (why === null) onActed?.();
  };

  return {
    busy,
    refused,
    asking: asking && b.canLetGo,
    press: (act, place) => {
      if (act !== 'letGo') return void run(act, place);
      setRefused(null);
      setAsking(true);
    },
    confirmLetGo: () => void run('letGo', 'top'),
    cancelLetGo: () => setAsking(false),
  };
}

/** Opens a place of the build's task. */
export const openOfTask = (taskId: string, what: 'task' | 'changes'): void => {
  const { openTask, openChanges } = useStore.getState();
  if (what === 'task') openTask(taskId);
  else openChanges(taskId);
};

/** Opens the task's Bot view. */
export const openBotView = (taskId: string): void =>
  useStore.getState().openTab(taskId, BOT_TAB);

/** How many files the task changed in each worktree, by its id; null until that is known. */
export function useChangedFiles(
  taskId: string | null,
  /** Counted again when this changes. */
  stamp: string,
): Record<string, number> | null {
  const [files, setFiles] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (taskId === null) return setFiles(null);
    let live = true;
    api()
      .invoke('review:files', taskId, { kind: 'all' })
      .then(
        ({ repos }) =>
          live &&
          setFiles(
            Object.fromEntries(
              repos
                .filter((r) => r.error === undefined)
                .map((r) => [r.workspaceId, r.files.length]),
            ),
          ),
        () => live && setFiles(null),
      );
    return () => {
      live = false;
    };
  }, [taskId, stamp]);
  return files;
}
