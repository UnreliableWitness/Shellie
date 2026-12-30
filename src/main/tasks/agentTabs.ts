import type { TerminalDef } from '../../shared/types';
import type { TabActivity } from '../attention/TabActivity';
import { readClaudeTurns } from '../sessions/claudeTranscript';
import type { TerminalManager } from '../services/TerminalManager';
import type { TaskServices } from './taskServices';

/** How long closing the tab of a build waits for its process. */
const CLOSE_TAB_MS = 30_000;
const TAB_STAYS =
  'The terminal could not be closed. Close it, and hand it back again. If that does not help, start Shellie again.';

type Deps = {
  terminals: Pick<TerminalManager, 'endFully'>;
  activity: Pick<TabActivity, 'view' | 'onState'> | undefined;
  /** The tabs on the task now; null for a task that is not there. */
  tabsOf: (taskId: string) => TerminalDef[] | null;
  /** The process of this tab is gone: tells the view, and whoever keeps something of the tab. */
  tabGone: (id: string) => Promise<void>;
  /** Takes these tabs off the task. */
  remove: (taskId: string, ids: string[]) => Promise<void>;
  /** Where Claude Code keeps this conversation; null when it has none by this id. */
  claudeFile: (session: string) => string | null;
  opencodeExists: (session: string) => boolean | null;
  /** What was said in an OpenCode conversation from `since` on; null when nothing here can read that. */
  opencodeTurns: (
    session: string,
    since: number,
  ) => { at?: number | null }[] | null | Promise<{ at?: number | null }[]>;
  /** When the person was active in the task, as [begin, end]. */
  activeIntervals: (taskId: string) => readonly (readonly [number, number])[];
};

/** The tabs that have a conversation of an agent: closing them for good, and what happened in them. */
export function createAgentTabs(d: Deps) {
  /**
   * The tabs that had one since Shellie started, and when their agent last worked. Kept after the tab is closed, as
   * its process may still be there, and what happened in it still counts.
   */
  const here = new Map<
    string,
    { taskId: string; session: string; workedAt: number }
  >();
  const hereSince = Date.now();
  d.activity?.onState((id, state) => {
    const tab = here.get(id);
    // Every turn says one of these two. As it opens an agent also says that it is ready (`idle`), and Claude Code asks
    // whether the folder is trusted (`blocked`), before anybody wrote.
    if (tab && (state === 'working' || state === 'done'))
      tab.workedAt = Date.now();
  });
  /** Tabs that `closeAgentTab` closes or closed. */
  const closed = new Set<string>();

  /** Remembers a tab that has a conversation. */
  const note = (taskId: string, def: TerminalDef): void => {
    if (def.sessionId && !here.has(def.id))
      here.set(def.id, { taskId, session: def.sessionId, workedAt: 0 });
  };

  const closeAgentTab: TaskServices['closeAgentTab'] = async (
    taskId,
    session,
    also = [],
  ) => {
    const tabs = d.tabsOf(taskId);
    if (!tabs) throw new Error(`Unknown task ${taskId}`);
    const listed = tabs.filter(
      (t) => also.includes(t.id) || t.sessionId === session,
    );
    // Also one that the person closed a moment ago: its process may not be gone yet.
    const before = [...here].flatMap(([id, t]) =>
      t.taskId === taskId && t.session === session ? [id] : [],
    );
    const ids = [...new Set([...listed.map((t) => t.id), ...before, ...also])];
    for (const id of ids) closed.add(id);
    const gone = await Promise.all(
      ids.map((id) => d.terminals.endFully(id, CLOSE_TAB_MS)),
    );
    if (gone.includes(false)) {
      for (const id of ids) closed.delete(id);
      throw new Error(TAB_STAYS);
    }
    for (const { id } of listed) await d.tabGone(id);
    if (listed.length > 0) await d.remove(taskId, ids);
  };

  /** Whether a turn was said after `at`; null when the conversation could not be read whole and shows none. */
  const saidSince = async (
    session: string,
    at: number,
  ): Promise<boolean | null> => {
    const isAfter = (turns: { at?: number | null }[]) =>
      turns.some((t) => typeof t.at === 'number' && t.at > at);
    const file = d.claudeFile(session);
    if (file) {
      let isWhole = true;
      const { turns, size } = await readClaudeTurns(file, {
        failed: (e) => {
          isWhole = false;
          console.warn('[terminals] a conversation was not read', e);
        },
      });
      return isAfter(turns) || (isWhole && size > 0 ? false : null);
    }
    try {
      const turns = await d.opencodeTurns(session, at);
      if (!turns) return null;
      // Asked after reading: one that is not there has no turns either.
      return (
        isAfter(turns) || (d.opencodeExists(session) === true ? false : null)
      );
    } catch (e) {
      console.warn('[terminals] a conversation was not read', e);
      return null;
    }
  };

  const wroteSince: TaskServices['wroteSince'] = async (
    taskId,
    session,
    at,
  ) => {
    for (const t of here.values())
      if (t.taskId === taskId && t.session === session && t.workedAt > at)
        return true;
    const said = await saidSince(session, at);
    if (said !== false) return said;
    // What an agent did after `/clear` while another Shellie had its tab is known to nobody.
    return d.activity && hereSince <= at ? false : null;
  };

  const activeAt: TaskServices['activeAt'] = (taskId) => {
    const printed = (d.tabsOf(taskId) ?? []).flatMap((t) => {
      const view = d.activity?.view(t.id);
      return view ? [Date.now() - view.quietFor] : [];
    });
    const times = [
      ...d.activeIntervals(taskId).map(([, end]) => end),
      ...printed,
    ];
    return times.length > 0 ? times.reduce((a, b) => Math.max(a, b)) : null;
  };

  return {
    note,
    /** A restart that was under way does not start the agent of a tab again that `closeAgentTab` closed. */
    isClosed: (id: string): boolean => closed.has(id),
    closeAgentTab,
    wroteSince,
    activeAt,
  };
}
