import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILD_REFUSALS,
  type BuildAct,
  type BuildView,
} from '../../../shared/buildView';
import { useLatest } from '../../hooks/useLatest';
import type { BotCreature } from '../../../shared/bots';
import type { Task } from '../../../shared/types';
import { api } from '../../api';
import { BOT_TAB, useStore, useTaskConnectionId } from '../../store';
import { finishWaits, isHandedOver } from './buildWords';
import { botError } from './useBotActions';
import { buildNote, keepBuildNote } from './buildNotes';
import { rereadBots, useBotsState } from './useBots';
import { useChangedCounts } from './useBuildLive';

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

/** The time now, told again every so often while `ticks`. */
export function useNow(ticks: boolean, everyMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticks) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [ticks, everyMs]);
  return now;
}

/** Where a button stands: a refusal is said there. */
export type ActPlace = 'top' | 'card' | 'bar';
/** What the page asks about first. Keep the task, while the bot still makes it, is done at once. */
export type BuildQuestion = 'letGo' | 'handBack' | 'keep';

export type BuildActs = {
  busy: BuildAct | null;
  refused: { place: ActPlace; why: string } | null;
  /** The question that is open: one at a time. */
  asking: BuildQuestion | null;
  press: (act: BuildAct, place: ActPlace) => void;
  confirm: () => void;
  cancel: () => void;
};

/** What `useBuildActs` goes by. */
type Acted = Pick<
  BuildView,
  'id' | 'state' | 'waits' | 'has' | 'canLetGo' | 'canHandBack' | 'canKeep'
> & { item: Pick<BuildView['item'], 'itemId'> };
/** For a page without a build (yet): nothing can be done with it. */
export const NO_BUILD: Acted = {
  id: '',
  state: 'waiting',
  waits: null,
  has: null,
  canLetGo: false,
  canHandBack: false,
  canKeep: false,
  item: { itemId: 0 },
};

/** Whether the person is at something else by now: neither on the button they pressed nor in its question. */
const isElsewhere = (pressed: HTMLElement | null): boolean => {
  const now = document.activeElement;
  return (
    now !== null &&
    now !== document.body &&
    now !== pressed &&
    now.closest('[role="alertdialog"]') === null
  );
};

/**
 * What a person does with a build, one thing at a time. After one that went through, `land` gives the focus to what is
 * there then, for the button that had it is often gone; after one that was refused the button gets it back.
 */
export function useBuildActs(
  project: string,
  b: Acted,
  land: () => void,
  {
    onActed,
    at = '',
    isOther = false,
  }: {
    onActed?: (act: BuildAct) => void;
    /**
     * Where the person chose to be, for one that stays mounted: no tab opens for who went elsewhere meanwhile. A page
     * that goes by itself is no such choice.
     */
    at?: string | null;
    /** Another question of the page is open, so none of these is. */
    isOther?: boolean;
  } = {},
): BuildActs {
  const [busy, setBusy] = useState<BuildAct | null>(null);
  const [refused, setRefused] = useState<BuildActs['refused']>(null);
  const [asked, setAsking] = useState<{
    what: BuildQuestion;
    place: ActPlace;
  } | null>(null);
  const [settled, setSettled] = useState<{ to: HTMLElement | null } | null>(
    null,
  );
  const landing = useLatest(land);
  const isRunning = useRef(false);
  const place = useRef<string | null>(at);
  useEffect(() => {
    place.current = at;
    return () => {
      place.current = null;
    };
  }, [at]);
  useEffect(() => {
    if (settled?.to?.isConnected) settled.to.focus();
    else if (settled) landing.current();
  }, [settled, landing]);

  // What was refused, or asked, was about the build as it was.
  useEffect(() => setRefused(null), [b.state, b.waits?.why]);
  const can = {
    letGo: b.canLetGo,
    handBack: b.canHandBack,
    keep: b.canKeep,
  };
  const asking = asked && !isOther && can[asked.what] ? asked.what : null;
  const isMoot = asked !== null && asking === null;
  useEffect(() => {
    if (!isMoot) return;
    setAsking(null);
    // The question had the focus, and took it along.
    if (document.activeElement === document.body) setSettled({ to: null });
  }, [isMoot]);

  /** Runs the call; gives why it was refused, or null. */
  const call = async (act: BuildAct): Promise<string | null> => {
    const { notify, openTask, openTab } = useStore.getState();
    const from = place.current;
    if (act === 'takeOver' || act === 'openTab' || act === 'keep') {
      const r = await api().invoke(
        act === 'keep' ? 'build:keep' : 'build:takeOver',
        project,
        b.id,
      );
      if (!r.ok) return r.reason;
      if (r.tabError !== null)
        notify(
          'warn',
          `${act === 'takeOver' || b.has ? 'You have it' : 'The task is yours'}, but its terminal could not be opened: ${r.tabError}`,
        );
      // Who had it already sits in that conversation.
      else if (!r.goesOn && !(act === 'keep' && b.has))
        notify(
          'info',
          'The bot’s own session is not there any more, so the terminal starts a new one.',
        );
      if (r.note) notify('info', r.note);
      // Not when the person went to another page meanwhile.
      if (from === null || place.current !== from) return null;
      if (r.terminalId === null) openTask(r.taskId);
      else openTab(r.taskId, r.terminalId);
      return null;
    }
    if (act === 'handBack') {
      const note = buildNote(project, b);
      const r = await api().invoke('build:handBack', project, b.id, note);
      if (!r.ok) return r.reason;
      if (r.asWas)
        notify(
          'info',
          // A stuck or ready build waits for a person, as it did before.
          b.state === 'stuck' || b.state === 'ready'
            ? 'Nothing was changed, so the build is as it was.'
            : 'Nothing was changed, so the bot goes on where it was.',
        );
      if (r.note) notify('info', r.note);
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

  const run = async (act: BuildAct, place: ActPlace, isAsked = false) => {
    if (isRunning.current) return;
    isRunning.current = true;
    const pressed = document.activeElement as HTMLElement | null;
    setBusy(act);
    setRefused(null);
    const why = await call(act).catch(botError);
    isRunning.current = false;
    const isGone = isElsewhere(pressed);
    setBusy(null);
    setAsking(null);
    setRefused(why === null ? null : { place, why });
    // The bar that asked gives the focus back to its own button by itself.
    if (why === null ? !isGone : !isAsked)
      setSettled({ to: why === null ? null : pressed });
    if (why === null && act === 'handBack') keepBuildNote(project, b, '');
    // The page did not know yet that nobody has it, or could not be read: it shows Take over then.
    if (why === BUILD_REFUSALS.notTaken) rereadBots(project);
    if (why === null) onActed?.(act);
  };

  return {
    busy,
    refused,
    asking,
    press: (act, place) => {
      const isAsked =
        act === 'letGo' || act === 'handBack' || (act === 'keep' && !!b.has);
      if (!isAsked) return void run(act, place);
      setRefused(null);
      setAsking({ what: act, place });
      // The page's own question about the task.
      useStore.getState().cancelDiscard();
    },
    confirm: () => {
      if (asked) void run(asked.what, asked.place, true);
    },
    cancel: () => setAsking(null),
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
  const counts = useChangedCounts(taskId, stamp, false);
  return useMemo(
    () =>
      counts && Object.fromEntries(counts.map((c) => [c.workspaceId, c.files])),
    [counts],
  );
}
