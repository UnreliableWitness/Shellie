import { budgetName } from '../cost/unattendedWords';
import { shareOf, usedOfLimit } from '../cost/limitWords';
import { itemName } from '../../../shared/botPr';
import {
  blocksOf,
  botDoes,
  botModelLabel,
  notHere,
  READY_BOTS,
  SHADOW_PER_DAY,
  type BotPage,
} from '../../../shared/bots';
import {
  botState,
  needsPerson,
  STATE_WORDS,
  stateWords,
  switchedOff,
  type BotState,
} from '../../../shared/botState';
import { eurWords } from '../../../shared/botFigures';
import type { CustomResult } from '../../../shared/botCustom';
import { isAsking, NUMBERS, wouldAsk } from '../../../shared/botImplement';
import type {
  BotCard,
  BotRunRow,
  BotsView,
  BotTeam,
} from '../../../shared/botView';
import type { KeeperReply } from '../../../shared/botKeeper';
import { eur, hhmm, plural, shortDate } from '../../format';
import { asksToBuild, buildsForYou } from './buildHere';

/** What the person can do about a state; the screen that shows the line knows where each leads. */
export type BotAction =
  | 'new-brain'
  | 'add'
  | 'turn-on'
  | 'bots'
  | 'open-bot'
  | 'change-limit'
  | 'open-cost'
  | 'carry-on'
  | 'share-brain'
  | 'resume-team'
  | 'stop';

/** `work`: this computer is working. `on`: bots are on here. `calm`: nothing to do. `warn`: it waits for the person. `bad`: it stopped. */
export type BotLine = {
  tone: 'work' | 'on' | 'calm' | 'warn' | 'bad';
  text: string;
  sub?: string;
  action?: { kind: BotAction; label: string; botId?: string };
};

const item = itemName;

/** When something happened, as a person says it: "today 14:02", "yesterday 9:10", "4 Dec, 14:02". */
export function whenWords(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => x.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day(d) === day(now)) return `today ${hhmm(d)}`;
  if (day(d) === day(yesterday)) return `yesterday ${hhmm(d)}`;
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${hhmm(d)}`;
}

/**
 * The team's pause, as the strip says it: "Paused for the whole team by Anna, today 14:02." and the reason after
 * it. A pause file this Shellie cannot read names nobody.
 */
export function teamPauseLine(p: NonNullable<BotsView['teamPause']>): BotLine {
  const who = p.me ? 'you' : p.by ? p.by.split(' ')[0] : 'a colleague';
  const when = p.at ? whenWords(p.at) : '';
  return {
    tone: 'warn',
    text: `Paused for the whole team by ${who}${when ? `, ${when}` : ''}.${p.reason ? ` ${p.reason}` : ''}`,
    sub: 'No bot runs on any computer until someone resumes them. A try still works.',
    action: { kind: 'resume-team', label: 'Resume for everyone' },
  };
}
/** "Anna's Shellie", or "A colleague's Shellie" when Azure DevOps does not say who. */
export const shellieOf = (by: string | null): string =>
  by ? `${by.split(' ')[0]}’s Shellie` : 'A colleague’s Shellie';
/** Whose computer did something: one name for it on every bot screen. */
export const computerOf = (by: string | null): string =>
  by ? `${by.split(' ')[0]}’s computer` : 'A colleague’s computer';

/** Whose computer runs the Security auditor, where that is another one than this. */
export const runsWhere = (card: BotCard): string =>
  card.runner ? `Runs on ${computerOf(card.runner.name)}.` : notHere({});

const others = (v: BotsView) => v.runners.filter((r) => !r.me);
const names = (list: string[]): string =>
  list.length <= 1
    ? (list[0] ?? '')
    : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;

/** How a limit reads: "500 000 tokens". */
export const limitWords = (l: BotsView['usage']['limit']): string =>
  l.kind === 'none'
    ? 'no limit'
    : l.kind === 'tokens'
      ? `${l.perDay.toLocaleString('en-US').replaceAll(',', ' ')} tokens`
      : `€ ${l.perDay.toFixed(2)}`;

export const hasAuditor = (v: BotsView): boolean =>
  v.bots.some((b) => b.bot.kind === 'auditor');
/** Said beside a limit over more bots, where a project has the Security auditor. */
export const AUDITOR_APART =
  'The Security auditor has a limit of its own: what it uses is not in this, and this does not stop it.';

/** What the strip says when this computer's limit for all projects is reached. */
export const COMPUTER_LIMIT_LINE =
  'This computer reached its daily limit for all projects. The bots start again tomorrow.';

/** How much of a day's limit is used, 0 to 1 and more; null when it cannot be told (no limit, or euros not known). */
const usedShare = (v: BotsView): number | null => {
  const l = v.usage.limit;
  if (l.kind === 'none' || l.perDay <= 0) return null;
  if (l.kind === 'tokens') return v.usage.tokens / l.perDay;
  return v.usage.eur === null ? null : v.usage.eur / l.perDay;
};

/**
 * This computer's limit for all projects, when it is nearer than the project's own (more of it is used): "all
 * projects on this computer: 940 000 of 1 000 000 tokens", with how much of it is used. Null when the project's is
 * the nearer one.
 */
export function computerNearer(
  v: BotsView,
): { text: string; share: number } | null {
  const c = v.computer;
  if (!c) return null;
  const share = shareOf(c.limit, c.used);
  // Nothing used on the computer yet: it is nearer than nothing, and "0 of …" says nothing.
  if (share === 0) return null;
  const own = usedShare(v);
  if (own !== null && own >= share) return null;
  return {
    text: `all projects on this computer: ${usedOfLimit(c.limit, c.used)}`,
    share,
  };
}

/** Today's use: "41 200 of 500 000 tokens · €0.15". Euros only when every model used has a price. */
export const usageWords = (v: BotsView): string => {
  const used = v.usage.tokens.toLocaleString('en-US').replaceAll(',', ' ');
  const tokens =
    v.usage.limit.kind === 'tokens'
      ? `${used} of ${limitWords(v.usage.limit)}`
      : `${used} tokens`;
  return v.usage.eur === null ? tokens : `${tokens} · ${eur(v.usage.eur)}`;
};

/** What the bot screens call a project's tracker and its items. */
export type TrackerWords = {
  tracker: string;
  item: string;
  items: string;
  /** "Work item", "Issue": the item as a label starts it. */
  Item: string;
};
export const AZURE_WORDS: TrackerWords = {
  tracker: 'Azure DevOps',
  item: 'work item',
  items: 'work items',
  Item: 'Work item',
};
export const GITHUB_WORDS: TrackerWords = {
  tracker: 'GitHub',
  item: 'issue',
  items: 'issues',
  Item: 'Issue',
};
/** The words for a project: GitHub's for a GitHub project, Azure DevOps' otherwise. */
export const trackerWords = (o: { provider?: string } | null | undefined) =>
  o?.provider === 'github' ? GITHUB_WORDS : AZURE_WORDS;

/** Whether the bot is left on where Shellie switched the others off: the Security auditor. */
const goesOn = (v: BotsView, card: BotCard): boolean =>
  v.settings.enabled && v.off !== null && !switchedOff(v, card);

/**
 * The bots that run again when bots are turned on here: `bot:switchOn`'s own rule, less those that are off by themselves
 * and the one another computer runs, which may still have an OK from when it ran here.
 */
const startAgain = (v: BotsView): BotCard[] =>
  v.bots.filter(
    (b) =>
      b.allowed &&
      b.state !== 'elsewhere' &&
      !goesOn(v, b) &&
      !v.settings.off.includes(b.bot.id),
  );

/** The names of these bots, as a sentence has them: "Triage and Scope guard". */
const botNames = (cards: BotCard[]): string =>
  names(cards.map((b) => b.bot.name));

/**
 * What turning bots on here starts again: "Triage starts again too. Scope guard needs a working agent first." Null when
 * no bot has an OK from earlier.
 */
export function startAgainWords(v: BotsView, how: string): string | null {
  const again = startAgain(v);
  const held = again.filter((b) => needsPerson(b.hold));
  const ready = again.filter((b) => !needsPerson(b.hold));
  return (
    [
      ready.length > 0 &&
        `${botNames(ready)} ${ready.length === 1 ? 'starts' : 'start'} again ${how}.`,
      held.length > 0 &&
        `${botNames(held)} ${held.length === 1 ? 'needs' : 'need'} a working agent first.`,
    ]
      .filter(Boolean)
      .join(' ') || null
  );
}

/** Whether bots are off on this computer: the person runs none, or Shellie switched them off. Of one bot: whether it is. */
export const offHere = (v: BotsView, card?: BotCard): boolean =>
  !v.settings.enabled || (card ? switchedOff(v, card) : v.off !== null);

/** Whether some bot takes work here now, or would without a pause: what "Pause all" is for. */
export const canPause = (v: BotsView): boolean =>
  !offHere(v) || v.bots.some((b) => goesOn(v, b) && runsHere(v, b));

/** A line of Shellie's own that is written for work items, in the project's words: "an issue" on GitHub. */
export const inWords = (says: string, w: TrackerWords): string =>
  w.item === AZURE_WORDS.item
    ? says
    : says
        .replace(/\b([Aa]) work item/g, `$1n ${w.item}`)
        .replaceAll('work item', w.item)
        .replaceAll('Work item', w.Item);

/** What a bot does, in a line. A ready-made bot's own line is written for work items: it says issue on GitHub. */
export function doesWords(
  bot: Parameters<typeof botDoes>[0],
  w: TrackerWords,
): string {
  const says = botDoes(bot);
  return READY_BOTS.some((r) => r.does === says) ? inWords(says, w) : says;
}

/** Why Shellie switched the bots off here, after "Shellie switched bots off here". */
function offWords(v: BotsView, reason: string): Pick<BotLine, 'text' | 'sub'> {
  const off = 'Shellie switched bots off here';
  if (/another model answered/i.test(reason))
    return {
      text: `${off}: another model answered.`,
      sub: 'The run was thrown away and nothing was posted.',
    };
  if (/sign.?in|token|not allowed|unauthori|permission/i.test(reason))
    return {
      text: `${off}: your ${trackerWords(v).tracker} sign-in may not comment in ${v.project}.`,
      sub: 'Nothing was lost.',
    };
  return {
    text: `${off}. ${reason.replace(/\.$/, '')}.`,
    sub: 'Nothing was posted.',
  };
}

/** Bots are off on this computer: whose doing it was, and which bots start again with Turn bots on here. */
function offLine(v: BotsView): BotLine {
  const again = startAgainWords(v, 'when you turn bots on here');
  const byShellie = v.settings.enabled && v.off !== null;
  const elsewhere =
    others(v).length > 0
      ? `They run on ${plural(others(v).length, 'other computer')}.`
      : 'No computer runs them now, so new work waits.';
  const said = byShellie
    ? offWords(v, v.off ?? '')
    : {
        // An OK given earlier: they ran here, so the person stopped them.
        text:
          Object.keys(v.settings.accepted).length > 0
            ? 'Bots are off here: you stopped them.'
            : 'Bots are off here.',
        sub: elsewhere,
      };
  const next =
    again ?? 'A bot starts here after you read what it may do and allow it.';
  const still = v.bots.filter(
    (b) =>
      goesOn(v, b) &&
      runsHere(v, b) &&
      b.hold === null &&
      pauseLines(v, b).length === 0,
  );
  const goes = still.length > 0 ? ` ${botNames(still)} goes on.` : '';
  return {
    tone: byShellie ? 'bad' : 'calm',
    text: said.text,
    sub: `${said.sub} ${next}${goes}`,
    ...(again && v.brain
      ? { action: { kind: 'turn-on', label: 'Turn bots on here' } }
      : {}),
  };
}

/** Whether the bot is on here and still starts nothing until the person does something about its agent. */
const needsAgent = (card: BotCard): boolean =>
  card.state === 'on' && needsPerson(card.hold);

const STATE_TAGS: Record<BotState, string> = {
  cannot: 'tag-warn',
  elsewhere: 'tag-muted',
  'needs-ok': 'tag-warn',
  'off-here': 'tag-muted',
  'all-off': 'tag-muted',
  'no-agent': 'tag-warn',
  practising: 'tag-muted',
  live: 'tag-green',
};

/** A bot's chip, the same wherever a bot is shown: its one state on this computer, in words. */
export const chipOf = (
  v: BotsView,
  card: Parameters<typeof botState>[1],
): { text: string; tag: string } => {
  const state = botState(v, card);
  const kind = 'bot' in card ? card.bot.kind : undefined;
  return { text: stateWords(state, kind).name, tag: STATE_TAGS[state] };
};

/** Whether the bot takes work here, practising or live: any other bot is shown dimmed. */
export const runsHere = (v: BotsView, card: BotCard): boolean =>
  ['practising', 'live'].includes(botState(v, card));

/** Why a bot waits on this computer while the others may run, on its page. */
export const holdWords = (
  h: NonNullable<BotCard['hold']>,
  card: BotCard,
): string => {
  const model = card.agent.model
    ? botModelLabel(card.agent.model)
    : 'its model';
  // Nobody waits for an audit, so a budget holds it for a person too.
  const byHand =
    card.bot.kind === 'auditor' ? '' : ' You can still start it yourself.';
  switch (h.why) {
    case 'no-model':
      return 'It waits: no agent is chosen for it on this computer yet.';
    case 'models-unread':
      return 'It waits: Shellie has not read OpenCode’s models yet. If this stays, check that OpenCode works here.';
    case 'model-gone':
      return `It waits: OpenCode does not list ${model} now. Choose another model if this stays.`;
    case 'agent-off':
      return `It waits: ${model} was switched off here after failing${h.reason ? ` (${h.reason.replace(/\.$/, '')})` : ''}. Test it again, or choose another.`;
    case 'agent-waits':
      return `It waits: ${model} failed the last times. It is tried again within an hour.`;
    case 'no-price':
      return `It waits: your limit is in euros and Shellie has no price for ${model}. Change the limit to tokens, or choose another model.`;
    case 'bot-limit':
      return 'It waits: this bot’s daily limit is used up. It starts again tomorrow.';
    case 'budget':
      return `It waits: the monthly budget is used up.${byHand}`;
    case 'budget-today':
      return `It waits until tomorrow: today’s share of the ${budgetName(card.agent.model)} is used.${byHand}`;
    case 'plan-limit':
      return `It waits: ${model} has reached the limit of your plan. It goes on when that resets.`;
    case 'repository-unread':
      return `It waits: ${h.reason ?? 'its repositories could not be read'}. It tries again within an hour.`;
  }
};

/** Which state speaks for all the bots where there is room for one: what the person can help first. */
const PLACE_ORDER: BotState[] = [
  'needs-ok',
  'no-agent',
  'live',
  'practising',
  'all-off',
  'off-here',
  'elsewhere',
];

/** The project's bots in the few words a row of Home's places has room for. */
export function placeLine(v: BotsView): string {
  if (v.running) return nowLine(v, null).text;
  if (v.teamPause) return 'Paused for the whole team';
  if (v.settings.enabled && v.off !== null) {
    const on = v.bots.filter((b) => goesOn(v, b) && runsHere(v, b));
    return on.length > 0
      ? `Only the ${botNames(on)} is on here`
      : STATE_WORDS['all-off'].name;
  }
  const states = v.bots.map((b) => botState(v, b));
  const first = PLACE_ORDER.find((s) => states.includes(s));
  if (!first) return 'None yet';
  const kinds = v.bots
    .filter((_, i) => states[i] === first)
    .map((b) => b.bot.kind);
  // Its words only when it is the one bot they are said of.
  return stateWords(first, kinds.length === 1 ? kinds[0] : undefined).name;
}

/** What the Bots line in the left bar shows beside its name (`off`: quietly); null when all is quiet. `note` finishes "Bots, …". */
export function navMark(
  v: BotsView | null,
): { kind: 'work' | 'wait' | 'off'; text: string; note: string } | null {
  if (!v) return null;
  if (v.running)
    return {
      kind: 'work',
      text: 'Working',
      note: `working on ${item(v.running.itemId, v.running.itemTitle, v.running.repo)}`,
    };
  // A computer whose person runs no bots is not marked for the bots that could run there.
  // Nor for an OK to build: the bot runs without it.
  if (
    v.settings.enabled &&
    (v.off !== null || waitingForYou(v).some((l) => l.tone !== 'calm'))
  )
    return { kind: 'wait', text: '', note: 'something waits for you' };
  if (v.fixes.some((f) => f.state === 'waiting'))
    return {
      kind: 'wait',
      text: '',
      note: `${plural(v.fixes.length, 'fix', 'fixes')} for a failed build ${v.fixes.length === 1 ? 'waits' : 'wait'} for you`,
    };
  if (v.asks.length > 0)
    return {
      kind: 'wait',
      text: '',
      note: `questions on ${plural(v.asks.length, 'item')} wait for you to post them`,
    };
  const built = buildsForYou(v).length;
  if (built > 0)
    return {
      kind: 'wait',
      text: '',
      note: `${plural(built, 'build')} of the Implementer ${built === 1 ? 'waits' : 'wait'} for you`,
    };
  // A proposal waits for any colleague, also one whose computer runs no bots.
  const asks = v.proposals.length + v.questions.length;
  if (asks > 0)
    return {
      kind: 'wait',
      text: '',
      note:
        v.questions.length === 0
          ? `${plural(asks, 'proposal')} for the brain ${asks === 1 ? 'waits' : 'wait'} for an answer`
          : `${asks} from the Brain keeper wait for an answer`,
    };
  // Quiet, as the person runs no bots here, and in the words Home has for it.
  if (!v.settings.enabled && needOk(v).length > 0)
    return {
      kind: 'off',
      text: STATE_WORDS['needs-ok'].name,
      note: 'a bot needs your OK',
    };
  if (v.bots.length > 0 && !v.settings.enabled)
    return { kind: 'off', text: 'Off here', note: 'off here' };
  return null;
}

/** A bot that needs the person's OK here; the others keep running meanwhile. */
function okLine(v: BotsView, b: BotCard): BotLine {
  const running = v.bots.some((x) => runsHere(v, x));
  return {
    tone: 'warn',
    text: `${b.bot.name} needs your OK.`,
    sub: `It runs on this computer only after you read what it may do and allow it.${running ? ' The other bots keep running.' : ''}`,
    action: {
      kind: 'open-bot',
      label: 'Read what it may do',
      botId: b.bot.id,
    },
  };
}
const needOk = (v: BotsView): BotCard[] =>
  v.bots.filter((b) => botState(v, b) === 'needs-ok');

/** A bot that is held, and why, with the way to its page. */
const holdLine = (b: BotCard, hold: NonNullable<BotCard['hold']>): BotLine => ({
  tone: 'warn',
  text: `${b.bot.name} cannot start on this computer now.`,
  sub: holdWords(hold, b),
  action: { kind: 'open-bot', label: 'Open its page', botId: b.bot.id },
});
/** The bots that start nothing until the person does something about their agent, a line each. */
const needsAgentLines = (v: BotsView): BotLine[] =>
  v.bots.flatMap((b) =>
    needsAgent(b) && b.hold && !offHere(v, b) ? [holdLine(b, b.hold)] : [],
  );

/** Of a used-up budget, wherever it is told. Not "what you start": the Security auditor waits for a person too. */
export const TASKS_RUN = 'Tasks you start yourself still run.';

/** Every bot that may run here is held: said of the one there is, else of all; null when none is held any more. */
function allHeldLine(v: BotsView, besideWaiting: boolean): BotLine | null {
  const held = v.bots.flatMap((b) =>
    b.state === 'on' && b.hold ? [{ b, hold: b.hold }] : [],
  );
  if (held.length === 0) return null;
  if (held.every((x) => x.hold.why === 'models-unread'))
    return {
      tone: 'calm',
      text: 'Waiting: reading OpenCode’s models.',
      sub: 'If this stays, check that OpenCode works on this computer.',
    };
  if (held.every((x) => x.hold.why === 'budget'))
    return {
      tone: 'warn',
      text: 'The bots wait: the monthly budget is used up.',
      sub: TASKS_RUN,
      action: { kind: 'open-cost', label: 'Open Cost' },
    };
  if (held.every((x) => x.hold.why === 'budget-today'))
    return {
      tone: 'calm',
      text: 'The bots wait until tomorrow: today’s share of the monthly budget is used.',
      sub: TASKS_RUN,
      action: { kind: 'open-cost', label: 'Open Cost' },
    };
  if (held.every((x) => x.hold.why === 'plan-limit'))
    return {
      tone: 'calm',
      text: 'The bots wait: their agent has reached the limit of your plan.',
      sub: 'They go on when that resets. A second model lets them go on now.',
      action: { kind: 'open-cost', label: 'Open Cost' },
    };
  if (held.length === 1) return holdLine(held[0].b, held[0].hold);
  const first = held.find((x) => needsAgent(x.b)) ?? held[0];
  return {
    tone: 'warn',
    text: 'No bot can start on this computer now.',
    sub: 'Each one waits for its own agent, model or limit.',
    // Beside the list each bot has its own way on.
    ...(besideWaiting
      ? {}
      : {
          action: {
            kind: 'open-bot',
            label: `Open ${first.b.bot.name}`,
            botId: first.b.bot.id,
          },
        }),
  };
}

/** A run whose bot has no row on the Bots page (a try of a bot that is being made): it is said, and stopped, on top. */
const rowlessRun = (v: BotsView): boolean =>
  v.running !== null && !v.bots.some((b) => b.bot.id === v.running?.botId);

/** Bots are on here: with what they do or wait for now, less what the list and the table below it say. */
function onLine(v: BotsView): BotLine {
  const line = (sub: string): BotLine => ({
    tone: 'on',
    text: 'Bots are on, on this computer.',
    sub,
  });
  if (v.running) return line('One is working now.');
  if (v.bots.length === 0)
    return line('This Shellie can run none of them: below is why.');
  if (startAgain(v).length === 0)
    return line(
      v.bots.some((b) => b.state === 'elsewhere')
        ? 'None of them runs here now: each needs your OK, is off here, or is not set to run here.'
        : 'None of them runs here now: each needs your OK, or is off here.',
    );
  const now = nowLine(v, null, { besideWaiting: true });
  // Said, with its way on, in the list of what needs the person.
  if (waitingForYou(v).some((w) => w.text === now.text)) return line(now.text);
  return {
    ...line([now.text, now.sub].filter(Boolean).join(' ')),
    ...(now.tone === 'calm' ? {} : { tone: now.tone }),
    ...(now.action ? { action: now.action } : {}),
  };
}

/**
 * How bots stand on this computer, for the top of the Bots page: on, paused (by whom and why) or off (whose doing,
 * and which start again). One line, two when the whole team is paused and bots are off or paused here besides.
 * Nothing of the tracker is asked for it: it changes only when something on this computer or in the brain does.
 */
export function hereLines(v: BotsView): BotLine[] {
  const out: BotLine[] = rowlessRun(v) ? [nowLine(v, null)] : [];
  if (v.bots.length + v.broken.length === 0) return out;
  const paused = pauseLines(v);
  out.push(...paused);
  if (offHere(v)) out.push(offLine(v));
  else if (paused.length === 0) out.push(onLine(v));
  return out;
}

/**
 * Who paused the bots, said once on top of the Bots page and of a bot's own (`card`): the whole team's pause, this
 * computer's.
 */
export const pauseLines = (v: BotsView, card?: BotCard): BotLine[] => [
  ...(v.teamPause ? [teamPauseLine(v.teamPause)] : []),
  ...((card ? !offHere(v, card) : canPause(v)) && v.settings.paused
    ? [pausedLine(v, null)]
    : []),
];

/** When this computer looked for work, by the clock: a look that finds nothing tells no screen, so "ago" would stand still. */
function lookedWords(at: number, now: Date): string {
  const when = new Date(at);
  return when.toDateString() === now.toDateString()
    ? `looked at ${hhmm(when)}`
    : `looked ${whenWords(when.toISOString(), now)}`;
}

/** Whether a bot is live or practising is the team's, whatever it does on this computer. */
export const forTheTeam = (card: BotCard): string =>
  card.bot.shadow
    ? 'For the team it is practising.'
    : 'For the team it is live.';

/** A practising bot that had its runs of the day here, which is not looked for until tomorrow. */
const practisedToday = (card: BotCard): boolean =>
  card.bot.shadow === true && card.practiceToday >= SHADOW_PER_DAY;
const PRACTISED_TODAY = `It had its ${SHADOW_PER_DAY} practice runs for today. It goes on tomorrow.`;

/** What makes every bot on this computer wait, in the words of `nowLine`. */
const ALL_WAIT: readonly BotsView['wait'][] = [
  'computer-limit',
  'limit',
  'backing-off',
  'error',
  'agents-busy',
  'battery',
  'dream-running',
];

/** Those that make the Security auditor wait too: it has a limit, and failures, of its own. */
const AUDITOR_WAITS: readonly BotsView['wait'][] = [
  'agents-busy',
  'battery',
  'dream-running',
];

/**
 * Why a bot that is on here does not get to work, whatever the others do: what holds it, else its runs of the day, else
 * a look that failed. One order for the table and the bot's page. Null when nothing does, and past a hold also while
 * bots are paused: then it does not go on tomorrow, and the page says the pause on top.
 */
export function whyIdle(v: BotsView, card: BotCard): BotLine | null {
  const state = botState(v, card);
  if (card.hold && ['no-agent', 'practising', 'live'].includes(state))
    return {
      tone: card.hold.why === 'models-unread' ? 'calm' : 'warn',
      text: holdWords(card.hold, card),
    };
  if (!runsHere(v, card) || pauseLines(v, card).length > 0) return null;
  // Before a failed look: it is not looked for at all.
  if (practisedToday(card)) return { tone: 'calm', text: PRACTISED_TODAY };
  if (card.lookFailed)
    return {
      tone: 'warn',
      text: `It cannot look for work on this computer: ${card.lookFailed.replace(/\.$/, '')}.`,
      sub: 'The other bots carry on.',
    };
  if (card.didNothing) return { tone: 'calm', text: card.didNothing };
  return null;
}

/** Whether the top of a bot's page has the button for live or practising: where the bot runs here, and is not at work. */
export const switchedOnTop = (v: BotsView, card: BotCard): boolean =>
  runsHere(v, card) && v.running?.botId !== card.bot.id;

/**
 * What one bot does on this computer right now, or what it waits for; what holds this bot comes first. Null when its
 * state says it all (it is off, or needs an OK), and while bots are paused, which the page says on top.
 */
export function nowOf(v: BotsView, card: BotCard, now: Date): BotLine | null {
  const r = v.running;
  if (r?.botId === card.bot.id)
    return {
      tone: 'work',
      text: `${r.kind === 'try' ? 'Being tried on' : 'Working on'} ${item(r.itemId, r.itemTitle, r.repo)}`,
      sub: r.step ?? (r.startedAt ? `since ${hhmm(r.startedAt)}` : undefined),
      action: { kind: 'stop', label: 'Stop' },
    };
  const state = botState(v, card);
  if (state === 'all-off' && v.settings.enabled)
    return { tone: 'bad', ...offWords(v, v.off ?? '') };
  const why = whyIdle(v, card);
  if (why) return why;
  if (!runsHere(v, card) || pauseLines(v, card).length > 0) return null;
  if (goesOn(v, card))
    return {
      tone: 'calm',
      text: 'Shellie switched the other bots off here. This one goes on.',
    };
  // Of what the others wait for, only this holds it; and no work comes in: its page says when its next look is.
  if (card.bot.kind === 'auditor' && (r || !AUDITOR_WAITS.includes(v.wait)))
    return null;
  if (r)
    return {
      tone: 'calm',
      text: `Waits: another bot is at work on ${item(r.itemId, r.itemTitle, r.repo)}.`,
    };
  if (ALL_WAIT.includes(v.wait))
    return nowLine(v, null, { besideWaiting: true });
  return {
    tone: 'calm',
    text:
      v.lastLook === null
        ? 'It has not looked for work yet.'
        : `Nothing new, ${lookedWords(v.lastLook, now)}.`,
  };
}

/** What all the project's bots did here in the last seven days. */
export const weekTotal = (v: BotsView): string => weekOf(v.bots);

/** What these bots did here in the last seven days: "48 runs, 2 failed, €3.70". */
export function weekOf(cards: BotCard[]): string {
  const all = cards.map((b) => b.figures);
  const sum = (of: 'runs' | 'failed' | 'unpriced') =>
    all.reduce((n, f) => n + f[of], 0);
  const cost = {
    eur: all.reduce<number | null>(
      (n, f) => (f.eur === null ? n : (n ?? 0) + f.eur),
      null,
    ),
    unpriced: sum('unpriced'),
  };
  if (sum('runs') === 0 && cost.eur === null && cost.unpriced === 0)
    return 'no runs';
  return [
    plural(sum('runs'), 'run'),
    sum('failed') > 0 ? `${sum('failed')} failed` : null,
    eurWords(cost),
  ]
    .filter(Boolean)
    .join(', ');
}

const pausedLine = (v: BotsView, waiting: string | null): BotLine => ({
  tone: 'calm',
  text: 'Paused on this computer.',
  sub:
    others(v).length > 0
      ? `The project’s bots still run on ${plural(others(v).length, 'other computer')}.`
      : (waiting ?? 'No other computer takes work.'),
  action: { kind: 'carry-on', label: 'Carry on' },
});

/** The one line that says how the project's bots are doing on this computer now (board 7's words). */
export function nowLine(
  v: BotsView,
  team: BotTeam | null,
  /** `besideWaiting`: the bots that wait for the person are said elsewhere; say how the others are doing. */
  o: { besideWaiting?: boolean } = {},
): BotLine {
  if (v.running) {
    const r = v.running;
    const bot = [...v.bots, ...(v.making ? [v.making] : [])].find(
      (b) => r.botId !== null && (b.asId ?? b.bot.id) === r.botId,
    )?.bot;
    const name = bot?.name ?? 'A bot';
    const on = item(r.itemId, r.itemTitle, r.repo);
    const since = r.startedAt ? `since ${hhmm(r.startedAt)}` : undefined;
    return {
      tone: 'work',
      text:
        r.kind === 'try'
          ? `Trying ${bot?.name ?? 'a bot'} on ${on}`
          : bot?.kind === 'triage'
            ? `Triaging ${on}`
            : `${name} is ${bot?.kind === 'auditor' ? 'looking at' : 'reading'} ${on}`,
      sub: r.step ?? since,
      action: { kind: 'stop', label: 'Stop' },
    };
  }
  if (!v.brain && v.brainOutdated)
    return {
      tone: 'warn',
      text: 'The project’s brain needs a newer Shellie.',
      sub: 'A colleague’s newer Shellie wrote it. Bots take no work here until this Shellie is updated.',
    };
  if (!v.brain && v.settings.enabled)
    return {
      tone: 'warn',
      text: 'Bots are on here, but the project has no brain any more.',
      sub: 'A bot’s job is a page in the brain. Nothing runs here until the project has one.',
      action: { kind: 'new-brain', label: 'New brain' },
    };
  if (!v.brain)
    return {
      tone: 'calm',
      text: 'A bot needs a brain.',
      sub: 'A bot’s job is a page in the project’s brain, so your colleagues have the same bots.',
      action: { kind: 'new-brain', label: 'New brain' },
    };
  if (v.bots.length === 0)
    return {
      tone: 'calm',
      text: `${v.project} has no bots yet`,
      sub: 'A bot does one job for the whole team, from the project’s brain.',
      action: { kind: 'add', label: 'Add the Triage bot' },
    };
  // The team's brake is for every colleague, also one whose computer runs no bots.
  if (v.teamPause) return teamPauseLine(v.teamPause);
  const waiting =
    team && team.waiting > 0 && team.claims.length === 0
      ? `${plural(team.waiting, 'new item')} ${team.waiting === 1 ? 'waits' : 'wait'}.`
      : null;
  if (offHere(v)) {
    const line = offLine(v);
    return {
      ...line,
      ...(waiting && others(v).length === 0 && !v.settings.enabled
        ? { text: `${line.text} ${waiting}` }
        : {}),
      action: line.action ?? { kind: 'bots', label: 'See the bots' },
    };
  }
  if (v.settings.paused) return pausedLine(v, waiting);
  const ok = needOk(v)[0];
  if (ok && !o.besideWaiting) return okLine(v, ok);
  if (v.wait === 'model-missing' || v.wait === 'held') {
    const line = allHeldLine(v, o.besideWaiting === true);
    if (line) return line;
  }
  const needs = needsAgentLines(v);
  if (needs.length > 0 && !o.besideWaiting) return needs[0];
  switch (v.wait) {
    case 'computer-limit':
      return {
        tone: 'warn',
        text: COMPUTER_LIMIT_LINE,
        action: { kind: 'change-limit', label: 'Change the limit' },
      };
    case 'limit':
      return {
        tone: 'warn',
        text: 'Today’s limit is used on this computer.',
        sub:
          others(v).length > 0
            ? `${names(others(v).map((r) => `${r.name.split(' ')[0]}’s`))} ${others(v).length === 1 ? 'computer carries' : 'computers carry'} on. Yours starts again at midnight.`
            : 'It starts again at midnight.',
        action: { kind: 'change-limit', label: 'Change the limit' },
      };
    case 'backing-off':
    case 'error':
      return {
        tone: 'warn',
        text: 'The last tries failed; this computer waits an hour.',
        sub: 'It tries again by itself, and switches bots off here if it keeps failing.',
      };
    case 'agents-busy':
      return {
        tone: 'calm',
        text: 'Waiting: one of your agents is working.',
        sub: 'It takes work again by itself.',
      };
    case 'battery':
      return {
        tone: 'calm',
        text: 'Waiting: this computer is on battery.',
        sub: 'It takes work again by itself.',
      };
    case 'dream-running':
      return {
        tone: 'calm',
        text: 'Waiting: a dream is running.',
        sub: 'It takes work again by itself.',
      };
    default:
  }
  const here = v.bots.filter((b) => runsHere(v, b));
  if (here.length > 0 && here.every(practisedToday))
    return {
      tone: 'calm',
      text: 'The practice runs for today are done on this computer.',
      sub: 'They go on tomorrow.',
    };
  const claim = team?.claims[0];
  if (claim)
    return {
      tone: 'calm',
      text: `${computerOf(claim.by)} is triaging ${item(claim.itemId)}`,
      sub: `since ${hhmm(claim.since)} · nothing for you to do`,
    };
  if (v.brain && !v.brain.shared)
    return {
      tone: 'calm',
      text: 'This brain is only on this computer, so only you run its bots.',
      action: { kind: 'share-brain', label: 'Share the brain' },
    };
  if (others(v).length === 0)
    return {
      tone: 'calm',
      text: 'Only this computer takes work.',
      sub: 'When Shellie is closed here, new items wait.',
    };
  return {
    tone: 'calm',
    // "To triage" only while Triage is the only bot.
    text: v.bots.some((b) => b.bot.kind !== 'triage')
      ? 'Nothing new for the bots.'
      : 'Nothing new to triage.',
    sub: 'This computer looks every five minutes.',
  };
}

/**
 * What needs the person: a line each, most pressing first. Empty when nothing does. That Shellie switched bots off
 * is not among them: it is the line on top. A bot that needs an OK is said where no bots run too, as its OK starts them; so is a page that cannot be run.
 */
export function waitingForYou(v: BotsView): BotLine[] {
  const out: BotLine[] = needOk(v).map((b) => okLine(v, b));
  out.push(...needsAgentLines(v));
  for (const b of v.bots)
    if (asksToBuild(v, b))
      out.push({
        tone: 'calm',
        text: `${b.bot.name} can build now. It needs your OK again.`,
        sub: 'Until then it goes on checking and asking, and builds nothing.',
        action: {
          kind: 'open-bot',
          label: 'Read what is new',
          botId: b.bot.id,
        },
      });
  for (const b of v.broken)
    out.push({
      tone: 'warn',
      text:
        b.reason === 'newer-shellie'
          ? `The bot “${b.id}” needs a newer Shellie.`
          : `The bot page bots/${b.id}.md cannot be read.`,
      sub:
        b.reason === 'newer-shellie'
          ? 'A colleague added it with a newer version. It runs on their computers.'
          : 'It runs on no computer until the page is repaired in the brain.',
    });
  return out;
}

/** "The team": the computers that take work. */
export function theTeam(v: BotsView): { text: string; sub: string } {
  const n = v.runners.length;
  if (n === 0)
    return {
      text: 'No computer takes work',
      sub: 'nobody switched bots on yet',
    };
  const who = names([
    ...(v.runners.some((r) => r.me) ? ['you'] : []),
    ...others(v).map((r) => r.name.split(' ')[0]),
  ]);
  return {
    text: `${plural(n, 'computer')} ${n === 1 ? 'takes' : 'take'} work`,
    sub: who,
  };
}

/** The try's button, in what the bot starts on. */
export function tryLabel(bot: Pick<BotPage, 'kind' | 'blocks'>): string {
  const starts = blocksOf(bot).starts;
  return starts === 'pull-request'
    ? 'Try it on a pull request'
    : starts === 'merged-pull-request'
      ? 'Try it on a merged pull request'
      : starts === 'failed-build'
        ? 'Try it on a failed build'
        : 'Try it on an item';
}

/** What a posted run of a bot made of blocks came to, in a few words. */
export function customSaid(c: CustomResult): string {
  if (c.nothing) return 'Nothing to say';
  return c.tags.length > 0 ? `Tagged ${c.tags.join(', ')}` : 'Commented';
}

/** Words that start a sentence, further on in one. */
export const inSentence = (says: string): string =>
  says.charAt(0).toLowerCase() + says.slice(1);

/** What a check of the Implementer came to, in a few words. Too big or too risky is asked about, like the unclear. */
export function implementSaid(
  r: Pick<BotRunRow, 'implement' | 'outcome'>,
): string {
  const n = r.implement?.questions.length ?? 0;
  if (wouldAsk(r))
    return `It would ask ${NUMBERS[n] ?? n} ${n === 1 ? 'question' : 'questions'}`;
  if (r.implement?.result === 'clear') return 'Clear';
  return isAsking(r.implement) ? 'Asked' : 'Left to a person';
}

/** What became of a Brain keeper's proposal or question: "accepted by Jan Maes, 21 Dec". */
export function keeperAnswerWords(a: KeeperReply): string {
  if (a.state === 'open') return 'waits for an answer';
  if (a.state === 'gone') return 'not in the brain any more';
  const did = a.state === 'dismissed' ? 'set aside' : a.state;
  return [
    did,
    a.by && ` by ${a.by}`,
    a.at && `, ${shortDate(a.at)}`,
    a.reason && `: ${a.reason}`,
  ]
    .filter(Boolean)
    .join('');
}

/** How a run ended, for a row. */
export function outcomeWords(r: {
  outcome: BotsView['runs'][number]['outcome'];
  reason: string | null;
  draft?: boolean;
  /** A run of the bot while it practised. */
  shadow?: boolean;
  /** The bot is Triage; any other bot reads. */
  triage?: boolean;
}): string {
  switch (r.outcome) {
    case 'running':
      return r.triage === false ? 'Reading…' : 'Triaging…';
    case 'posted':
      return 'Posted';
    case 'tried':
      return r.draft
        ? 'Tried with a draft'
        : r.shadow
          ? 'Practice run, nothing posted'
          : 'Tried, nothing posted';
    case 'lost-claim':
      return 'Another computer was first';
    case 'stopped':
      return 'Stopped';
    case 'failed':
      return r.reason ?? 'Failed';
  }
}
