import { jobKey } from '../../../shared/botTracker';
import type { BotPage } from '../../../shared/bots';
import type { BotRun, BotStore } from '../BotStore';
import { pickedHere, postedHere } from './clear';

/** What a look is told about the items this computer knows (`lookTriaged`). */
export type Known = {
  postedHere: ReadonlySet<string>;
  pickedHere: ReadonlySet<string>;
  seen: Map<string, number>;
};

/**
 * Whether a practising run is the bot's one run on its target: a limit that stopped it leaves that to be done, and so
 * does a run that had no repository to read.
 */
export const isPractised = (
  r: Pick<BotRun, 'limited' | 'tooBig' | 'unread'>,
): boolean => !r.unread && (!r.limited || r.tooBig === true);

/**
 * What the scheduler keeps of an Implementer from look to look, per project and bot, for as long as the app runs. The
 * other kinds have none of it: only this one comes back to an item, when somebody answered it.
 */
export function implementerTurns(store: Pick<BotStore, 'runs'>) {
  const seen = new Map<
    string,
    { shadow: boolean; known: Set<string>; seen: Map<string, number> }
  >();
  /** Per item a person gave back, its newest practising run at that moment: that run does not count as done. */
  const givenBack = new Map<string, string>();
  const botKey = (project: string, botId: string) => `${project}\n${botId}`;
  const itemKey = (project: string, botId: string, key: string) =>
    `${botKey(project, botId)}\n${key}`;
  /** Newest first, so `find` gives the last practising run on the item. */
  const practised = (project: string, botId: string, key: string) =>
    store
      .runs(project)
      .find(
        (r) =>
          r.shadow === true &&
          isPractised(r) &&
          r.botId === botId &&
          jobKey({ itemId: r.itemId, repo: r.repo ?? null }) === key,
      );

  return {
    known(project: string, bot: Pick<BotPage, 'id' | 'shadow'>): Known {
      const runs = store.runs(project);
      const posted = postedHere(runs);
      const picked = pickedHere(runs);
      const now = new Set([
        ...[...posted].map((k) => `posted ${k}`),
        ...[...picked].map((k) => `picked ${k}`),
      ]);
      const shadow = bot.shadow === true;
      const was = seen.get(botKey(project, bot.id));
      // What was not eligible may be now: the rules are others for a bot that practises, and for an item that was
      // asked about or picked here.
      const same =
        was?.shadow === shadow && [...now].every((k) => was.known.has(k));
      const kept = same ? was.seen : new Map<string, number>();
      seen.set(botKey(project, bot.id), { shadow, known: now, seen: kept });
      return { postedHere: posted, pickedHere: picked, seen: kept };
    },
    /** Of the items the bot practised on, those a person did not give back since. */
    done: (project: string, botId: string, targets: string[]): string[] =>
      targets.filter((key) => {
        const back = givenBack.get(itemKey(project, botId, key));
        return (
          back === undefined || practised(project, botId, key)?.id !== back
        );
      }),
    /** The person gives an item back: it is looked at afresh. */
    forget(project: string, botId: string, key: string): void {
      seen.delete(botKey(project, botId));
      const run = practised(project, botId, key);
      if (run) givenBack.set(itemKey(project, botId, key), run.id);
    },
  };
}
