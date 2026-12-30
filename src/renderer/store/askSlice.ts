import type { StoreApi } from 'zustand';
import {
  brainAskKey,
  brainJobKey,
  type AskProgress,
} from '../../shared/askProgress';
import {
  askOwner,
  withQuote,
  type AskExchange,
  type AskThread,
} from '../../shared/brainAsk';
import { errorMessage } from '../../shared/errors';
import { clip } from '../../shared/text';
import { api } from '../api';
// Only the type: the store makes this slice while its own file loads.
import type { Store } from '../store';
import { track } from '../telemetry';

/** An ask as it is being written: the text and the selected text it is about. */
export type AskDraft = { text: string; quote: string | null };
export const NO_ASK_DRAFT: AskDraft = { text: '', quote: null };

/** What is said of a run that ended unseen, and the way to its thread. */
type AskSign = { label: string; go: () => void; noticeId?: string };

/** How long a Mod+L request waits for its box to show. */
const ASK_FOCUS_LAPSE_MS = 800;

/** Which thread an asker's current exchanges are: its id, its brain and when it began. */
type ThreadMeta = { id: string; brainId: string; startedAt: number };

/** The task of an asker's key (`askOwner`); null for a brain's own page. */
export const ownerTask = (owner: string): string | null =>
  owner.startsWith('brain:') ? null : owner;

let threadSeq = 0;
const newThreadId = () => `th${Date.now().toString(36)}-${++threadSeq}`;

/** Every thread, the askers' current ones marked, as main keeps them (`brainAsk:save`). */
export function askThreadsToSave(
  s: Pick<Store, 'brainAsksByTask' | 'brainAskThread' | 'brainAskEarlier'>,
): AskThread[] {
  const current = Object.entries(s.brainAsksByTask).flatMap(
    ([owner, exchanges]): AskThread[] => {
      const meta = s.brainAskThread[owner];
      return meta && exchanges.length > 0
        ? [{ ...meta, taskId: ownerTask(owner), current: true, exchanges }]
        : [];
    },
  );
  return [...current, ...s.brainAskEarlier];
}
/** How a question was asked, for the count of each. */
export type AskVia = 'typed' | 'suggested' | 'follow-up';
let askSeq = 0;

/** The store's part for questions to an agent: what is written, waits, runs, was answered and was not seen yet. */
export type AskSlice = {
  /** What is being written in each ask box, by its thread's key: kept while another page shows. */
  askDrafts: Record<string, AskDraft>;
  setAskDraft(key: string, update: (d: AskDraft) => AskDraft): void;
  /** The one ask per thread that waits for the run under way: sent when that run is done, for this session. */
  askQueue: Record<string, AskDraft>;
  /** Makes what is in the box the waiting ask; nothing when one waits already or the box is empty. */
  queueAsk(key: string): void;
  /** The waiting ask, taken out to be sent; null when none waits. */
  takeQueuedAsk(key: string): AskDraft | null;
  /** The waiting ask goes back into the box (the run was stopped or could not finish, or it was taken back). */
  returnQueuedAsk(key: string): void;
  /** The ask box last asked for (Mod+L), by its thread's key; `n` counts up so asking again counts. */
  askFocus: { key: string; n: number } | null;
  focusAsk(key: string): void;
  /** How many views show each ask's thread now, by its key: a run that ends in a thread on screen gets no sign. */
  askOnScreen: Record<string, number>;
  /** A view began or stopped showing a thread; showing it is having seen what it had to say. */
  setAskOnScreen(key: string, showing: boolean): void;
  /** The threads whose run ended while nobody looked: what to say of each and the way to it. */
  askUnseen: Record<string, AskSign>;
  /**
   * A run ended: unless its thread is on screen in the window in front, it is marked unseen and a notice with
   * Show says so. Going there (the notice, a Needs you line) or showing the thread takes the mark away.
   */
  askEnded(key: string, sign: AskSign): void;
  /** Goes to an unseen thread and takes its mark away. */
  showAsk(key: string): void;
  /** The window came back to the front: what is on screen there counts as seen. */
  windowFocused(): void;
  /**
   * What each task asked its brain from the Brain tab, oldest first. Here and not in the tab, so an answer lands
   * while another task or tab is showing. Kept for the session.
   */
  brainAsksByTask: Record<string, AskExchange[]>;
  /** Whether the task's Brain tab shows its answers instead of its start. */
  brainAskOpenByTask: Record<string, boolean>;
  /** The thread each asker's current exchanges are (`brainAsksByTask`); set by its first question. */
  brainAskThread: Record<string, ThreadMeta>;
  /** The threads that are no asker's current one: put away by New question, or of a task that is gone. */
  brainAskEarlier: AskThread[];
  /** Puts the asker's thread away as an earlier one and starts empty. Nothing while an answer is coming. */
  newBrainQuestion(owner: string): void;
  /** Makes an earlier thread the asker's current one; the current one takes its place among the earlier. */
  openBrainThread(owner: string, threadId: string): void;
  /** Takes in the threads main kept (once, at the start): an asker that asked meanwhile keeps what it has. */
  loadBrainThreads(threads: AskThread[]): void;
  /**
   * Asks the task's brain and shows the answers: a follow-up continues the session of the last answer. Nothing for
   * an empty question or while one runs. Never rejects: a failure is kept on the exchange.
   */
  askBrain(
    /** The asker (`askOwner`): a task's id, or `brain:<id>` for the brain's own page. */
    taskId: string,
    brainId: string,
    question: string,
    via: AskVia,
    /** The exchange this one takes the place of (Ask again, Try again). */
    replaceId?: string,
    /** Text of an earlier answer the question is about. */
    quote?: string | null,
  ): Promise<void>;
  stopBrainAsk(taskId: string): void;
  /**
   * What the agent of each running ask is doing (`ask:progress`), by `brainAskKey` or `dreamAskKey`. Main sends an
   * empty one when a run starts, so what an earlier run left is never shown for the next. Running brain jobs are here
   * too, by `brainJobKey`, until `dropJobProgress` sees them ended.
   */
  askProgress: Record<string, AskProgress>;
  setAskProgress(key: string, p: AskProgress): void;
  /** Forgets the steps of these brain jobs (they are no longer running). */
  dropJobProgress(jobIds: string[]): void;
  setBrainAskOpen(taskId: string, open: boolean): void;
};

export function askSlice(
  set: StoreApi<Store>['setState'],
  get: StoreApi<Store>['getState'],
  /** Counts up with the store's own notices. */
  noticeNumber: () => number,
  brainTab: string,
): AskSlice {
  /** A thread is seen: its mark and its notice go. */
  const seenAsk = (key: string): void =>
    set((s) => {
      const sign = s.askUnseen[key];
      if (!sign) return {};
      const { [key]: _seen, ...rest } = s.askUnseen;
      return {
        askUnseen: rest,
        notices: sign.noticeId
          ? s.notices.filter((n) => n.id !== sign.noticeId)
          : s.notices,
      };
    });
  return {
    askDrafts: {},
    setAskDraft: (key, update) =>
      set((s) => {
        const next = update(s.askDrafts[key] ?? NO_ASK_DRAFT);
        const { [key]: _was, ...rest } = s.askDrafts;
        return {
          askDrafts:
            next.text === '' && next.quote === null
              ? rest
              : { ...rest, [key]: next },
        };
      }),
    askQueue: {},
    queueAsk: (key) =>
      set((s) => {
        const draft = s.askDrafts[key];
        const text = draft?.text.trim() ?? '';
        if (s.askQueue[key] || text === '') return {};
        const { [key]: _sent, ...rest } = s.askDrafts;
        return {
          askDrafts: rest,
          askQueue: { ...s.askQueue, [key]: { text, quote: draft.quote } },
        };
      }),
    takeQueuedAsk: (key) => {
      const waiting = get().askQueue[key] ?? null;
      if (waiting)
        set((s) => {
          const { [key]: _taken, ...rest } = s.askQueue;
          return { askQueue: rest };
        });
      return waiting;
    },
    returnQueuedAsk: (key) =>
      set((s) => {
        const waiting = s.askQueue[key];
        if (!waiting) return {};
        const { [key]: _back, ...rest } = s.askQueue;
        const typed = s.askDrafts[key];
        return {
          askQueue: rest,
          askDrafts: {
            ...s.askDrafts,
            [key]: {
              text: typed?.text
                ? `${waiting.text}\n${typed.text}`
                : waiting.text,
              quote: waiting.quote ?? typed?.quote ?? null,
            },
          },
        };
      }),
    askFocus: null,
    focusAsk: (key) => {
      const n = (get().askFocus?.n ?? 0) + 1;
      set({ askFocus: { key, n } });
      // A request no box took (none showed for it) lapses: a box that shows much later does not take the cursor.
      setTimeout(() => {
        if (get().askFocus?.n === n) set({ askFocus: null });
      }, ASK_FOCUS_LAPSE_MS);
    },
    askOnScreen: {},
    setAskOnScreen: (key, showing) => {
      set((s) => {
        const n = Math.max(0, (s.askOnScreen[key] ?? 0) + (showing ? 1 : -1));
        const { [key]: _was, ...others } = s.askOnScreen;
        return { askOnScreen: n > 0 ? { ...others, [key]: n } : others };
      });
      // Shown: seen.
      if (showing) seenAsk(key);
    },
    windowFocused: () => {
      // Back in front: a thread that was on screen all along is seen now.
      for (const key of Object.keys(get().askUnseen))
        if ((get().askOnScreen[key] ?? 0) > 0) seenAsk(key);
    },
    askUnseen: {},
    askEnded: (key, sign) => {
      const looking =
        (get().askOnScreen[key] ?? 0) > 0 &&
        (typeof document === 'undefined' || document.hasFocus());
      if (looking) return;
      // One notice per thread: a newer end takes the place of the one before.
      seenAsk(key);
      const noticeId = `ask:${key}:${noticeNumber()}`;
      set((s) => ({
        askUnseen: { ...s.askUnseen, [key]: { ...sign, noticeId } },
        notices: [
          ...s.notices,
          {
            id: noticeId,
            level: 'info',
            message: sign.label,
            action: { label: 'Show', run: () => get().showAsk(key) },
          },
        ],
      }));
    },
    showAsk: (key) => {
      const sign = get().askUnseen[key];
      if (!sign) return;
      seenAsk(key);
      sign.go();
    },
    brainAsksByTask: {},
    brainAskOpenByTask: {},
    brainAskThread: {},
    brainAskEarlier: [],
    newBrainQuestion: (owner) =>
      set((s) => {
        const exchanges = s.brainAsksByTask[owner] ?? [];
        const meta = s.brainAskThread[owner];
        if (
          !meta ||
          exchanges.length === 0 ||
          exchanges.some((e) => e.status === 'running')
        )
          return {};
        const { [owner]: _thread, ...threads } = s.brainAskThread;
        const { [owner]: _asks, ...asks } = s.brainAsksByTask;
        return {
          brainAskThread: threads,
          brainAsksByTask: asks,
          brainAskEarlier: [
            { ...meta, taskId: ownerTask(owner), current: false, exchanges },
            ...s.brainAskEarlier,
          ],
        };
      }),
    openBrainThread: (owner, threadId) =>
      set((s) => {
        const wanted = s.brainAskEarlier.find((t) => t.id === threadId);
        const exchanges = s.brainAsksByTask[owner] ?? [];
        if (!wanted || exchanges.some((e) => e.status === 'running')) return {};
        const meta = s.brainAskThread[owner];
        const put: AskThread[] =
          meta && exchanges.length > 0
            ? [{ ...meta, taskId: ownerTask(owner), current: false, exchanges }]
            : [];
        return {
          brainAskThread: {
            ...s.brainAskThread,
            [owner]: {
              id: wanted.id,
              brainId: wanted.brainId,
              startedAt: wanted.startedAt,
            },
          },
          brainAsksByTask: { ...s.brainAsksByTask, [owner]: wanted.exchanges },
          brainAskOpenByTask: { ...s.brainAskOpenByTask, [owner]: true },
          brainAskEarlier: [
            ...put,
            ...s.brainAskEarlier.filter((t) => t.id !== threadId),
          ],
        };
      }),
    loadBrainThreads: (threads) =>
      set((s) => {
        const asks = { ...s.brainAsksByTask };
        const meta = { ...s.brainAskThread };
        const earlier = [...s.brainAskEarlier];
        // A thread that is here already (the load ran twice) is not taken in again.
        const have = new Set([
          ...Object.values(meta).map((m) => m.id),
          ...earlier.map((t) => t.id),
        ]);
        for (const t of threads) {
          if (have.has(t.id)) continue;
          have.add(t.id);
          const owner = askOwner(t.taskId, t.brainId);
          if (t.current && !meta[owner] && !(asks[owner]?.length ?? 0)) {
            asks[owner] = t.exchanges;
            meta[owner] = {
              id: t.id,
              brainId: t.brainId,
              startedAt: t.startedAt,
            };
          } else earlier.push({ ...t, current: false });
        }
        return {
          brainAsksByTask: asks,
          brainAskThread: meta,
          brainAskEarlier: earlier,
        };
      }),
    askProgress: {},
    setAskProgress: (key, p) =>
      set((s) => ({ askProgress: { ...s.askProgress, [key]: p } })),
    dropJobProgress: (jobIds) => {
      const keys = jobIds
        .map(brainJobKey)
        .filter((k) => get().askProgress[k] !== undefined);
      // Nothing to drop: the same state, so no component renders again.
      if (keys.length === 0) return;
      set((s) => {
        const rest = { ...s.askProgress };
        for (const k of keys) delete rest[k];
        return { askProgress: rest };
      });
    },
    askBrain: async (taskId, brainId, question, via, replaceId, quote) => {
      const q = question.trim();
      const all = get().brainAsksByTask[taskId] ?? [];
      if (!q || all.some((e) => e.status === 'running')) return;
      track('brain.screen.action', { action: `ask-${via}` });
      // Unlike any id kept from an earlier start of the app.
      const id = `ask${Date.now().toString(36)}-${++askSeq}`;
      // What the agent of the question before was doing is not this one's (main says so too, a moment later).
      const key = brainAskKey(taskId);
      if (get().askProgress[key])
        set((s) => {
          const { [key]: _gone, ...rest } = s.askProgress;
          return { askProgress: rest };
        });
      // Asked again: the new exchange takes the place of the one that was stopped or could not finish.
      const at = replaceId ? all.findIndex((e) => e.id === replaceId) : -1;
      const before = at === -1 ? all : all.slice(0, at);
      const after = at === -1 ? [] : all.slice(at + 1);
      const resumed = before.findLast((e) => e.answer?.sessionId)?.answer;
      const resume = resumed?.sessionId ?? null;
      const patch = (over: Partial<AskExchange>) =>
        set((s) => {
          const thread = s.brainAsksByTask[taskId];
          // The task went away while the agent read: nothing to fill in.
          if (!thread?.some((e) => e.id === id)) return {};
          return {
            brainAsksByTask: {
              ...s.brainAsksByTask,
              [taskId]: thread.map((e) =>
                e.id === id ? { ...e, ...over } : e,
              ),
            },
          };
        });
      set((s) => ({
        brainAsksByTask: {
          ...s.brainAsksByTask,
          [taskId]: [
            ...before,
            {
              id,
              question: q,
              ...(quote ? { quote } : {}),
              status: 'running',
              startedAt: Date.now(),
              answer: null,
              error: null,
              refused: null,
            },
            ...after,
          ],
        },
        brainAskOpenByTask: { ...s.brainAskOpenByTask, [taskId]: true },
        // The asker's first question begins its thread.
        ...(s.brainAskThread[taskId]
          ? {}
          : {
              brainAskThread: {
                ...s.brainAskThread,
                [taskId]: { id: newThreadId(), brainId, startedAt: Date.now() },
              },
            }),
      }));
      /** Said when the run ended while nobody looked at its thread; the way back is to the asker's own view. */
      const ended = (words: string) =>
        get().askEnded(key, {
          label: `${words} “${clip(q, 60)}”`,
          go: () => {
            const task = ownerTask(taskId);
            if (task !== null && get().tasks.some((t) => t.id === task)) {
              get().openTask(task);
              get().setTab(task, brainTab);
              get().setBrainAskOpen(taskId, true);
            } else get().go({ kind: 'brain', brainId, focus: 'ask' });
          },
        });
      try {
        const out = await api().invoke(
          'brain:ask',
          brainId,
          ownerTask(taskId),
          withQuote(q, quote),
          resume,
          taskId,
          resumed?.agent ?? null,
        );
        if (out.ok) {
          patch({ status: 'done', answer: out.answer });
          // The question that waited is asked now; the sign comes when nothing more is on its way.
          const next = get().takeQueuedAsk(key);
          if (next)
            void get().askBrain(
              taskId,
              brainId,
              next.text,
              'follow-up',
              undefined,
              next.quote,
            );
          else ended('The brain answered');
        } else if (out.stopped) {
          patch({ status: 'stopped', endedAt: Date.now() });
          get().returnQueuedAsk(key);
        } else {
          patch({ status: 'failed', error: out.message, refused: out.refused });
          get().returnQueuedAsk(key);
          ended('The brain could not answer');
        }
      } catch (e) {
        patch({ status: 'failed', error: errorMessage(e) });
        get().returnQueuedAsk(key);
        ended('The brain could not answer');
      }
    },
    stopBrainAsk: (taskId) => {
      track('brain.screen.action', { action: 'ask-stop' });
      void api()
        .invoke('brain:askStop', taskId)
        .catch(() => undefined);
    },
    setBrainAskOpen: (taskId, open) =>
      set((s) => ({
        brainAskOpenByTask: { ...s.brainAskOpenByTask, [taskId]: open },
      })),
  };
}
