import {
  botAgentOf,
  BOT_AGENT_LABELS,
  mayBuild,
  whyNoBuild,
} from '../../../shared/bots';
import { botState, STATE_WORDS } from '../../../shared/botState';
import type { BotCard, BotsView } from '../../../shared/botView';
import type { BuildView } from '../../../shared/buildView';
import { hhmm } from '../../format';
import type { BotLine } from './botWords';

/**
 * What the Implementer's page and the lists say of building on this computer: whether it may, with what, what it is at,
 * and why it does not go on. A build itself has its words in `buildWords.ts`.
 */

/** Whether the bot builds on this computer at all, whatever it needs before it does. */
const canBuild = (v: BotsView, card: BotCard): boolean =>
  card.bot.kind === 'implementer' &&
  v.building !== null &&
  v.building.unread === undefined;

const isOn = (v: BotsView, card: BotCard): boolean =>
  ['practising', 'live', 'no-agent'].includes(botState(v, card));

/** Whether the page asks for the OK again: the bot runs here on one from before it could build. */
export const asksToBuild = (v: BotsView, card: BotCard): boolean =>
  canBuild(v, card) && isOn(v, card) && !mayBuild(v.settings, card.bot);

/** What the person can do when the chosen agent cannot build; null when it can, or none is chosen. */
export function agentWords(model: string | null): string | null {
  const why = model === null ? null : whyNoBuild(model);
  return (
    why &&
    `${why} With ${BOT_AGENT_LABELS[botAgentOf(model)]} the bot checks and asks, and what is clear waits. Choose Claude Code for it, and it builds too.`
  );
}

/** What a state comes to, for the Implementer where it builds; for any other bot the words every bot has. */
export function stateSays(v: BotsView, card: BotCard): string {
  const state = botState(v, card);
  const builds =
    canBuild(v, card) &&
    mayBuild(v.settings, card.bot) &&
    agentWords(card.agent.model) === null;
  if (builds && state === 'practising')
    return 'It checks real items, and builds one of the clear ones a day at most. Nothing leaves this computer, and each result is on its own page.';
  if (builds && state === 'live')
    return 'It asks on the items that are not clear and builds the clear ones. You open each pull request.';
  return STATE_WORDS[state].says;
}

export type BuildLine = {
  tone: BotLine['tone'];
  text: string;
  /** The run whose page is the build's. */
  runId?: string;
  /** The way on is another agent, or the OK for building. */
  agent?: true;
  allow?: true;
};

/** What the bot builds here now, or why it builds nothing, a line each. Empty when there is nothing to say. */
export function buildLines(v: BotsView, card: BotCard): BuildLine[] {
  const { building } = v;
  if (!building || card.bot.kind !== 'implementer' || !isOn(v, card)) return [];
  if (building.unread !== undefined)
    return [{ tone: 'warn', text: building.unread }];
  const out: BuildLine[] = [];
  const now = building.current;
  if (now) {
    const what = `#${now.itemId} ${now.itemTitle}`;
    const runId = v.builds.find((b) => b.id === now.id)?.runId;
    out.push({
      tone: now.waits?.yours ? 'warn' : now.going ? 'work' : 'calm',
      text: !now.here
        ? (now.waits?.yours && now.waits.says) ||
          `This computer builds one item at a time, and ${what} in ${now.project} has its turn.`
        : now.waits
          ? `The build of ${what} waits. ${now.waits.says}`
          : `Building ${what}.`,
      ...(now.here && runId ? { runId } : {}),
    });
  }
  if (building.newer) out.push({ tone: 'warn', text: building.newer });
  if (asksToBuild(v, card))
    return [
      ...out,
      {
        tone: 'calm',
        text: 'It builds nothing here until you allow that.',
        allow: true,
      },
    ];
  const agent = agentWords(card.agent.model);
  if (agent) out.push({ tone: 'warn', text: agent, agent: true });
  const limit = building.limits[card.bot.id];
  if (!agent && !now && limit && limit.used >= limit.perDay)
    out.push({
      tone: 'calm',
      text: 'Its tokens for building are used up for today. It builds again tomorrow, or when you raise that limit.',
    });
  for (const r of building.resting)
    out.push({
      tone: 'warn',
      text: `${r.says.replace(/([^.!?])$/, '$1.')} Nothing is built there until ${hhmm(r.until)}.`,
    });
  return out;
}

/** The builds that go nowhere until the person does something: done, stuck, or stopped for them. */
export const buildsForYou = (v: BotsView): BuildView[] =>
  v.builds.filter(
    (b) => b.state === 'ready' || b.state === 'stuck' || b.waits?.yours,
  );

/** Such a build in a row: what it is, and what it waits for. */
export function buildWaitsWords(b: BuildView): { text: string; sub?: string } {
  const on = `${b.item.repo ?? ''}#${b.item.itemId} ${b.item.title}`;
  if (b.state === 'stuck')
    return {
      text: `stuck on ${on}`,
      sub: b.stuck?.question ?? b.stuck?.reason,
    };
  if (b.state !== 'ready')
    return { text: `waits for you on ${on}`, sub: b.waits?.says };
  if (b.pulls.length > 0)
    return {
      text: `not every pull request is open for ${on}`,
      sub: b.reason ?? undefined,
    };
  return {
    text: `built ${on}. Open the pull request?`,
    sub: b.practising
      ? 'The bot is practising: nothing leaves this computer until you open it.'
      : undefined,
  };
}
