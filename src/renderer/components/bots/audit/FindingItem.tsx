import { capital } from '../../../../shared/text';
import { useState } from 'react';
import type { FindingItem as Item } from '../../../../shared/botAudit';
import { startName, type StartableBot } from '../../../../shared/botStart';
import type { BotTarget } from '../../../../shared/botTracker';
import { api } from '../../../api';
import { shortDate } from '../../../format';
import { taskForItem } from '../../../homeView';
import { BOT_TAB, useStore } from '../../../store';
import { BotSays, useBotOnItem } from '../ItemBots';
import { botError } from '../useBotActions';

/** Starts the bot on an item; why it did not start, or null. */
export async function startOnItem(
  project: string,
  bot: Pick<StartableBot, 'botId'>,
  item: BotTarget & { title: string },
): Promise<string | null> {
  try {
    const r = await api().invoke('bot:start', project, bot.botId, item);
    return r.ok ? null : r.reason;
  } catch (e) {
    return botError(e);
  }
}

/** The work item a finding has: a link to it, and what the Implementer or a task does with it, or the start of one. */
export function FindingItem({
  project,
  item,
  title,
  noun,
  bot,
}: {
  project: string;
  item: Item;
  title: string;
  noun: string;
  /** The project's Implementer; null when it has none. */
  bot: StartableBot | null;
}) {
  const { openTask, setTab, notify } = useStore.getState();
  const [isStarting, setStarting] = useState(false);
  const target = { itemId: item.id, repo: item.repo };
  const on = useBotOnItem(project, target);
  const task = useStore((s) =>
    taskForItem(
      { id: String(item.id), project: item.repo },
      project,
      item.repo === null ? 'azure-devops' : 'github',
      s.tasks,
      s.repos,
    ),
  );
  const work = useStore((s) => (task ? s.botWork[task.id] : undefined));
  const label = `${noun} ${item.id}`;
  const start = async () => {
    if (!bot) return;
    setStarting(true);
    const why = await startOnItem(project, bot, { ...target, title });
    setStarting(false);
    if (why !== null) notify('error', `${bot.name} was not started. ${why}`);
  };
  return (
    <div className="audit-item">
      <span>
        <button
          type="button"
          className="link"
          onClick={() => void api().invoke('shell:openExternal', item.url)}
        >
          {capital(label)}
        </button>{' '}
        <span className="muted">
          made {shortDate(item.at)}. The finding stays until the bot no longer
          sees it.
        </span>
      </span>
      {task ? (
        <button
          type="button"
          className="btn"
          aria-label={`Open the task for ${label}`}
          onClick={() => {
            if (work) setTab(task.id, BOT_TAB);
            openTask(task.id);
          }}
        >
          {work && task.status !== 'done' ? work.says : 'Open task'}
        </button>
      ) : (
        <>
          {on && <BotSays on={on} label={label} />}
          {bot && (!on || on.off === 'row') && (
            <button
              type="button"
              className="btn"
              disabled={isStarting}
              aria-label={`Start ${startName(bot)} on ${label}`}
              onClick={() => void start()}
            >
              Start {startName(bot)}
            </button>
          )}
        </>
      )}
    </div>
  );
}
