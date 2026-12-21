import { itemName } from '../../../shared/botPr';
import { blocksOf, botModelLabel, type BotPage } from '../../../shared/bots';
import type { CustomResult } from '../../../shared/botCustom';
import type {
  BotCard,
  BotHold,
  BotsView,
  BotTeam,
} from '../../../shared/botView';
import { compact, eur, hhmm, plural } from '../../format';

/** What the person can do about a state; the screen that shows the line knows where each leads. */
export type BotAction =
  | 'new-brain'
  | 'add'
  | 'setup'
  | 'open-bot'
  | 'change-limit'
  | 'carry-on'
  | 'share-brain'
  | 'read-job'
  | 'resume-team'
  | 'stop';

/** `work`: this computer is working. `calm`: nothing to do. `warn`: it waits for the person. `bad`: it stopped. */
export type BotLine = {
  tone: 'work' | 'calm' | 'warn' | 'bad';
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

/** Whether this computer takes work for the project when there is some. */
export const takesWork = (v: BotsView): boolean =>
  v.settings.enabled &&
  !v.settings.paused &&
  v.off === null &&
  v.teamPause === null;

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

/** What the strip says when this computer's limit for all projects is reached. */
export const COMPUTER_LIMIT_LINE =
  'This computer reached its daily limit for all projects. The bots start again tomorrow.';

const spaced = (n: number) => n.toLocaleString('en-US').replaceAll(',', ' ');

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
  if (!c || c.perDay <= 0) return null;
  const share = c.tokens / c.perDay;
  // Nothing used on the computer yet: it is nearer than nothing, and "0 of …" says nothing.
  if (share === 0) return null;
  const own = usedShare(v);
  if (own !== null && own >= share) return null;
  return {
    text: `all projects on this computer: ${spaced(c.tokens)} of ${spaced(c.perDay)} tokens`,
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

/** A week's tokens and, when known, euros: "31k tokens · €0.12"; null when nothing ran. */
export const weekCost = (w: BotsView['bots'][number]['week']): string | null =>
  w.tokens > 0
    ? [`${compact(w.tokens)} tokens`, w.eur !== null ? eur(w.eur) : null]
        .filter(Boolean)
        .join(' · ')
    : null;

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

/** Why bots switched themselves off, as the sentence that follows "Switched off on this computer:". */
function offLine(v: BotsView, reason: string): BotLine {
  if (/another model answered/i.test(reason))
    return {
      tone: 'bad',
      text: 'Switched off on this computer: another model answered.',
      sub: 'The run was thrown away and nothing was posted.',
      action: { kind: 'setup', label: 'Open the setup' },
    };
  if (/sign.?in|token|not allowed|unauthori|permission/i.test(reason))
    return {
      tone: 'warn',
      text: `Your ${trackerWords(v).tracker} sign-in may not comment in ${v.project}.`,
      sub: 'Bots are paused on this computer. Nothing was lost.',
      action: { kind: 'setup', label: 'Open the setup' },
    };
  return {
    tone: 'bad',
    text: `Switched off on this computer: ${reason.charAt(0).toLowerCase()}${reason.slice(1).replace(/\.$/, '')}.`,
    sub: 'Nothing was posted. Switch them on again in the setup.',
    action: { kind: 'setup', label: 'Open the setup' },
  };
}

/** What shadow means, in the two lines a bot's page has room for. */
export const SHADOW_SAYS =
  'It runs on real work and posts nothing. Each run is kept as a try you can read, and post if it is right.';

/** A bot in shadow's runs on this computer, for its card and its page: "3 runs in shadow on this computer". */
export const shadowRunsWords = (n: number): string =>
  n === 0
    ? 'No run in shadow on this computer yet'
    : `${plural(n, 'run')} in shadow on this computer`;

/** What bots are, in the one sentence a page with nothing to count yet says. */
export const botsDo = (w: TrackerWords = AZURE_WORDS): string =>
  `Bots read new ${w.items}, pull requests or failed builds and leave a comment or a fix, on your computer, in your name.`;
export const BOTS_DO = botsDo();

/** How one bot stands on this computer, as its chip says it. */
export const BOT_CHIP = {
  on: 'On here',
  'off-here': 'Off here',
  'needs-tick': 'Waits for your tick',
  'not-on': 'Not on here',
} as const;

/** The holds that end only when the person does something about the bot's agent, model or limit. */
const NEEDS_PERSON: BotHold[] = [
  'no-model',
  'model-gone',
  'agent-off',
  'no-price',
];
/** Whether the bot is on here and still starts nothing until the person does something about its agent. */
export const needsAgent = (card: BotCard): boolean =>
  card.state === 'on' &&
  card.hold !== null &&
  NEEDS_PERSON.includes(card.hold.why);

/** A bot's chip, wherever a bot is shown: one that is held until the person acts is not said to be plainly on. */
export const chipOf = (card: BotCard): { text: string; tag: string } =>
  needsAgent(card)
    ? { text: 'Choose an agent', tag: 'tag-warn' }
    : {
        text: BOT_CHIP[card.state],
        tag:
          card.state === 'on'
            ? 'tag-green'
            : card.state === 'needs-tick'
              ? 'tag-warn'
              : 'tag-muted',
      };

/** Why a bot waits on this computer while the others may run, on its page. */
export const holdWords = (
  h: NonNullable<BotCard['hold']>,
  card: BotCard,
): string => {
  const model = card.agent.model
    ? botModelLabel(card.agent.model)
    : 'its model';
  switch (h.why) {
    case 'no-model':
      return 'It waits: it has no agent on this computer yet. Choose one here.';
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
  }
};

/** The project's bots in the few words a row of Home's places has room for. */
export function placeLine(v: BotsView): string {
  if (v.running) return nowLine(v, null).text;
  if (v.teamPause) return 'Paused for the whole team';
  if (v.off) return 'Switched off here';
  const first = v.bots.find(needsAgent) ?? v.bots[0];
  return first ? chipOf(first).text : 'None yet';
}

/** What the Bots line in the left bar shows beside its name; null when all is quiet. `note` finishes "Bots, …". */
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
  if (waitingForYou(v).length > 0)
    return { kind: 'wait', text: '', note: 'something waits for you' };
  if (v.fixes.some((f) => f.state === 'waiting'))
    return {
      kind: 'wait',
      text: '',
      note: `${plural(v.fixes.length, 'fix', 'fixes')} for a failed build ${v.fixes.length === 1 ? 'waits' : 'wait'} for you`,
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
  if (v.bots.length > 0 && !v.settings.enabled)
    return { kind: 'off', text: 'Off here', note: 'off on this computer' };
  return null;
}

/** A bot that waits for the person's tick; the others keep running meanwhile. */
function tickLine(v: BotsView, b: BotsView['bots'][number]): BotLine {
  const running = v.bots.some((x) => x.state === 'on');
  return {
    tone: 'warn',
    text: `${b.bot.name} waits for your tick.`,
    sub: running
      ? 'It runs here after you read what it may do. The other bots keep running.'
      : 'It runs on this computer only after you have read what it may do.',
    action: { kind: 'read-job', label: 'Read its job', botId: b.bot.id },
  };
}

/** A bot that is held, and why, with the way to its page. */
const holdLine = (b: BotCard, hold: NonNullable<BotCard['hold']>): BotLine => ({
  tone: 'warn',
  text: `${b.bot.name} cannot start on this computer now.`,
  sub: holdWords(hold, b),
  action: { kind: 'open-bot', label: 'Open its page', botId: b.bot.id },
});
/** The bots that start nothing until the person does something about their agent, a line each. */
const needsAgentLines = (v: BotsView): BotLine[] =>
  v.bots.flatMap((b) => (needsAgent(b) && b.hold ? [holdLine(b, b.hold)] : []));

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

/**
 * The strip at the top of the Bots page: how the bots are doing now, without repeating what waits for the person
 * (that is listed under "Waiting for you"). Null when, beside that list, it would say nothing of its own.
 */
export function stripLine(v: BotsView, team: BotTeam | null): BotLine | null {
  const waits = waitingForYou(v);
  if (waits.length === 0) return nowLine(v, team);
  if (v.wait === 'needs-tick') return null;
  const line = nowLine(v, team, { besideWaiting: true });
  return waits.some((w) => w.text === line.text) ? null : line;
}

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
            : `${name} is reading ${on}`,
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
  if (!v.settings.enabled)
    return waiting && others(v).length === 0
      ? {
          tone: 'calm',
          text: `No computer is taking work right now. ${waiting}`,
          sub: 'The first Shellie that is switched on takes them, oldest first.',
          action: { kind: 'setup', label: 'Let this computer run them' },
        }
      : {
          tone: 'calm',
          text: 'This computer does not run the project’s bots.',
          sub:
            others(v).length > 0
              ? `They run on ${plural(others(v).length, 'other computer')}.`
              : 'They run on a computer only after its owner switches them on.',
          action: { kind: 'setup', label: 'Let this computer run them' },
        };
  if (v.off !== null) return offLine(v, v.off);
  if (v.settings.paused)
    return {
      tone: 'calm',
      text: 'Paused on this computer.',
      sub:
        others(v).length > 0
          ? `The project’s bots still run on ${plural(others(v).length, 'other computer')}.`
          : (waiting ?? 'No other computer takes work.'),
      action: { kind: 'carry-on', label: 'Carry on' },
    };
  const tick = v.bots.find((b) => b.state === 'needs-tick');
  if (tick && !o.besideWaiting) return tickLine(v, tick);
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
    // "To triage" only while Triage is the whole crew.
    text: v.bots.some((b) => b.bot.kind !== 'triage')
      ? 'Nothing new for the bots.'
      : 'Nothing new to triage.',
    sub: 'This computer looks every five minutes.',
  };
}

/** What waits for the person: every line that needs them, most pressing first. Empty when nothing does. */
export function waitingForYou(v: BotsView): BotLine[] {
  const out: BotLine[] = [];
  if (!v.settings.enabled) return out;
  if (v.off !== null) out.push(offLine(v, v.off));
  for (const b of v.bots.filter((x) => x.state === 'needs-tick'))
    out.push(tickLine(v, b));
  if (v.off === null) out.push(...needsAgentLines(v));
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

/** "This computer": when it takes work, in the words of the setup. */
export function thisComputer(v: BotsView): { text: string; sub: string } {
  if (!v.settings.enabled)
    return { text: 'Does not take work', sub: 'bots are not switched on here' };
  if (!v.brain)
    return {
      text: 'Takes no work',
      sub: v.brainOutdated
        ? 'the project’s brain needs a newer Shellie'
        : 'the project has no brain',
    };
  if (v.teamPause)
    return {
      text: 'Paused for the whole team',
      sub: 'takes no work until someone resumes',
    };
  if (v.settings.paused)
    return { text: 'Paused', sub: 'takes no work until you carry on' };
  const sub = [
    v.settings.when === 'agents-idle'
      ? 'never while one of your agents works'
      : 'also while your agents work',
    v.settings.mainsOnly ? 'only on mains power' : null,
  ].filter(Boolean);
  return { text: 'Takes work while Shellie is open', sub: sub.join(' · ') };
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

/** What a bot did with `n` things, in its own noun: "3 pull requests read". The card and the bot's page share it. */
export function weekDone(
  bot: Pick<BotPage, 'kind' | 'blocks'>,
  n: number,
): string {
  if (bot.kind !== 'custom') return `${plural(n, 'item')} triaged`;
  const starts = blocksOf(bot).starts;
  return starts === 'pull-request'
    ? `${plural(n, 'pull request')} read`
    : starts === 'merged-pull-request'
      ? `${plural(n, 'merged pull request')} read`
      : starts === 'failed-build'
        ? `${plural(n, 'failed build')} read`
        : `${plural(n, 'item')} checked`;
}

/** A bot's week on this computer: "5 items triaged this week on this computer · 1 rated high risk". */
export function weekWords(
  w: BotsView['bots'][number]['week'],
  bot: Pick<BotPage, 'kind' | 'blocks'>,
): string {
  const n = w.posted + w.failed;
  if (n === 0) return 'Nothing on this computer this week';
  return [
    `${weekDone(bot, w.posted)} this week on this computer`,
    w.highRisk > 0 ? `${w.highRisk} rated high risk` : null,
    w.failed > 0 ? `${w.failed} failed` : null,
    weekCost(w),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** A Brain keeper's week on its card: what it checked here, and what the team answered so far. */
export function keeperWeekWords(
  k: NonNullable<BotsView['bots'][number]['keeper']>,
): string {
  const answers =
    k.accepted + k.declined > 0
      ? `${k.accepted} accepted, ${k.declined} declined so far`
      : null;
  if (k.checked === 0) return answers ?? 'Nothing on this computer this week';
  return [
    `${plural(k.checked, 'closed item')} this week on this computer`,
    k.proposed > 0 ? `${k.proposed} proposed` : null,
    k.asked > 0 ? `${k.asked} asked` : null,
    k.covered > 0 ? `${k.covered} already in the brain` : null,
    answers,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** How a run ended, for a row. */
/** What a posted run of a bot made of blocks came to, in a few words. */
export function customSaid(c: CustomResult): string {
  if (c.nothing) return 'Nothing to say';
  return c.tags.length > 0 ? `Tagged ${c.tags.join(', ')}` : 'Commented';
}

export function outcomeWords(r: {
  outcome: BotsView['runs'][number]['outcome'];
  reason: string | null;
  draft?: boolean;
  /** A run of the bot in shadow. */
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
          ? 'In shadow, nothing posted'
          : 'Tried, nothing posted';
    case 'lost-claim':
      return 'Another computer was first';
    case 'stopped':
      return 'Stopped';
    case 'failed':
      return r.reason ?? 'Failed';
  }
}

const READ_NAMES = {
  brain: 'the brain',
  repos: 'the repositories',
  'work-items': 'work items',
  'pull-requests': 'merged pull requests',
  'build-log': 'the failed build’s log',
  wiki: 'the project’s wiki',
} as const;
const listed = (names: string[]) =>
  names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** What a bot may read and write, a sentence each, for the list a colleague ticks. */
export function mayWords(
  bot: Pick<BotPage, 'kind' | 'blocks'>,
  w: TrackerWords = AZURE_WORDS,
): {
  reads: string;
  writes: string;
} {
  const b = blocksOf(bot);
  const name = (r: keyof typeof READ_NAMES) =>
    r === 'work-items' ? w.items : READ_NAMES[r];
  if (b.starts === 'failed-build')
    return {
      reads: `May read ${listed(b.reads.map((r) => (r === 'build-log' ? 'the failed build’s log' : r === 'repos' ? 'the code' : name(r))))}.`,
      writes:
        'May make a fix on this computer. Nothing is pushed until you say so.',
    };
  if (b.starts === 'merged-pull-request')
    return {
      reads: `May read ${listed(b.reads.map((r) => (r === 'pull-requests' ? 'the merged pull request' : r === 'repos' ? 'its repository' : name(r))))}.`,
      writes: `May change one page of the project’s wiki in ${w.tracker} per merged pull request, or add one page.`,
    };
  if (b.starts === 'pull-request')
    return {
      reads: `May read ${listed(b.reads.map((r) => (r === 'pull-requests' ? 'the pull request' : name(r))))}.`,
      writes:
        'May write one summary and up to ten comments on lines of a pull request; on a later version only what is new, three at most. It never votes.',
    };
  const on = `on a ${b.starts === 'new-work-item' ? 'new' : 'closed'} ${w.item}`;
  const comment = b.writes.includes('comment');
  const tags = `its tags (${b.tags.join(', ')})`;
  return {
    reads: `May read ${listed(b.reads.map(name))}.`,
    writes:
      bot.kind === 'keeper'
        ? `May keep one proposal or question in the brain, and set one tag ${on}.`
        : bot.kind === 'triage'
          ? `May write one comment and three tags ${on}.`
          : comment && b.tags.length > 0
            ? `May write one comment and set ${tags} ${on}.`
            : comment
              ? `May write one comment ${on}.`
              : `May set ${tags} ${on}.`,
  };
}
