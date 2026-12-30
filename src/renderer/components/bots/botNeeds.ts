import {
  BOT_KINDS,
  removedBotName,
  type BotCreature,
} from '../../../shared/bots';
import { itemName } from '../../../shared/botPr';
import type { BotsView } from '../../../shared/botView';
import { plural } from '../../../shared/text';
import { kindName } from '../../../shared/botRecord';
import { recordWords } from './cockpit/OpensItself';
import { buildsForYou, buildWaitsWords } from './buildHere';
import { holdsRepositoryWords, youHave } from './buildWords';
import { implementSaid, waitingForYou } from './botWords';
import { inSentence, type BotLine } from './botLine';

export const pageName = (page: string) => page.replace(/^wiki\//, '');

/** One thing of the bots that waits for the person, in words and data; the Bots page adds the cards. */
export type BotNeed = {
  key: string;
  creature: BotCreature | null;
  /** The bot's name. */
  name: string;
  text: string;
  sub?: string;
  tone: BotLine['tone'];
  action?: BotLine['action'];
  /** What stands still until it is answered, when that is known. */
  holds: string | null;
  /** The run whose page is where it is read and answered. */
  runId?: string;
  /** The task to go to instead of that page. */
  taskId?: string;
  /** The bot on whose own page it is answered. */
  botId?: string;
  /** Answered in the brain, on its Dreams tab. */
  dreamsOf?: string;
  /** The Brain keeper's: Home's list has it as the brain's. */
  keeper?: true;
  fix?: BotsView['fixes'][number];
  question?: BotsView['questions'][number];
};

/**
 * The Security auditor's one row, however many findings are open: it stays until each has an answer. What they say is on
 * its own page alone.
 */
function auditNeed(
  audit: NonNullable<BotsView['audit']>,
  card: BotsView['bots'][number] | undefined,
): BotNeed {
  const name = card?.bot.name ?? BOT_KINDS.auditor.name;
  return {
    key: 'audit',
    creature: card?.creature ?? BOT_KINDS.auditor.creature,
    name,
    tone: 'warn',
    text: audit.unreadable
      ? `${name} · the file with its findings cannot be read`
      : `${name} · ${plural(audit.open, 'finding')} to decide on`,
    sub: audit.unreadable
      ? 'Nothing was deleted. The bot waits until the file is put right.'
      : undefined,
    holds: null,
    botId: audit.botId,
  };
}

/**
 * Everything of the bots that waits for the person, in one order: the state lines, the fixes, the keeper's, the
 * Implementer's questions and builds, the Security auditor's findings. The Bots page and Home's list both come from here.
 */
export function botNeeds(view: BotsView, lines: BotLine[]): BotNeed[] {
  const card = (botId?: string) => view.bots.find((b) => b.bot.id === botId);
  const keeperName =
    view.bots.find((b) => b.bot.kind === 'keeper')?.bot.name ?? 'Brain keeper';
  const asker = view.bots.find((b) => b.bot.kind === 'implementer');
  const implementer = BOT_KINDS.implementer;
  return [
    ...lines.map((l): BotNeed => ({
      key: `line:${l.text}`,
      creature: card(l.action?.botId)?.creature ?? null,
      name: card(l.action?.botId)?.bot.name ?? '',
      text: l.text,
      sub: l.sub,
      tone: l.tone,
      action: l.action,
      holds: null,
    })),
    ...view.fixes.map((f): BotNeed => {
      const name = card(f.botId)?.bot.name ?? removedBotName(f);
      return {
        key: `fix:${f.runId}`,
        creature: card(f.botId)?.creature ?? 'shrimp',
        name,
        tone: 'warn',
        text: `${name} · ${f.pipeline} ${f.buildNumber} failed at ${f.step} · ${f.state === 'stale' ? 'the branch moved since the fix' : 'a fix is ready'}`,
        holds: null,
        fix: f,
      };
    }),
    // One row for all of them: they are decided about in the brain, with everything else dreaming proposes.
    ...(view.proposals.length > 0
      ? [
          {
            key: 'proposals',
            creature: 'snail' as const,
            name: keeperName,
            tone: 'warn' as const,
            text: `${keeperName} · ${plural(view.proposals.length, 'change')} proposed for the brain`,
            holds: null,
            keeper: true as const,
            ...(view.brain ? { dreamsOf: view.brain.id } : {}),
          },
        ]
      : []),
    ...view.questions.map((q): BotNeed => ({
      key: `question:${q.id}`,
      creature: 'snail',
      name: keeperName,
      tone: 'warn',
      text: `${keeperName} · a question about #${q.itemId}`,
      holds: null,
      keeper: true,
      question: q,
    })),
    ...view.asks.map((r): BotNeed => ({
      key: `questions:${r.id}`,
      creature: asker?.creature ?? null,
      name: asker?.bot.name ?? implementer.name,
      tone: 'warn',
      text: `${asker?.bot.name ?? implementer.name} · ${inSentence(implementSaid(r))} on ${itemName(r.itemId, null, r.repo)} ${r.itemTitle}`,
      sub: asker?.bot.shadow
        ? 'The bot is practising, so nothing was posted.'
        : 'Nothing was posted yet.',
      holds: null,
      runId: r.id,
    })),
    ...buildsForYou(view).map((b): BotNeed => {
      const name = card(b.bot)?.bot.name ?? implementer.name;
      const { text, sub } = buildWaitsWords(b);
      const isYours = youHave(b);
      return {
        key: `build:${b.id}`,
        creature: card(b.bot)?.creature ?? implementer.creature,
        name,
        tone: 'warn',
        // It is the person's now, so it does not begin with the bot.
        text: isYours ? text : `${name} · ${text}`,
        sub,
        holds: isYours
          ? (sub ?? null)
          : b.holdsRepository !== null
            ? holdsRepositoryWords(b.holdsRepository)
            : (b.waits?.holds ?? null),
        runId: b.runId,
        ...(isYours && b.taskId ? { taskId: b.taskId } : {}),
      };
    }),
    ...view.builds
      .filter((b) => b.asked?.state === 'person')
      .map((b): BotNeed => {
        const name = card(b.bot)?.bot.name ?? implementer.name;
        return {
          key: `asked:${b.id}:${b.asked?.round}`,
          creature: card(b.bot)?.creature ?? implementer.creature,
          name,
          tone: 'warn',
          text: `${name} · a comment on its pull request needs you: ${itemName(b.item.itemId, null, b.item.repo)} ${b.item.title}`,
          sub: b.asked?.reason ?? undefined,
          holds: null,
          runId: b.runId,
        };
      }),
    ...Object.entries(view.records).flatMap(([botId, records]) =>
      records
        .filter((r) => r.asks)
        .map((r): BotNeed => {
          const name = card(botId)?.bot.name ?? implementer.name;
          return {
            key: `opens:${botId}:${r.kind}:${r.state}`,
            creature: card(botId)?.creature ?? implementer.creature,
            name,
            tone: 'warn',
            text:
              r.state === 'back'
                ? `${name} · stopped opening pull requests for ${kindName(r)} by itself`
                : `${name} · can open its pull requests for ${kindName(r)} by itself`,
            sub: recordWords(r),
            holds: null,
            botId,
          };
        }),
    ),
    ...(view.audit && (view.audit.open > 0 || view.audit.unreadable)
      ? [auditNeed(view.audit, card(view.audit.botId))]
      : []),
    ...(view.keeperUnreadable
      ? [
          {
            key: 'keeper-unreadable',
            creature: 'snail' as const,
            name: keeperName,
            tone: 'calm' as const,
            text: `${keeperName} · its proposals were written by a newer Shellie`,
            sub: 'Update Shellie to see and answer them.',
            holds: null,
          },
        ]
      : []),
  ];
}

/**
 * The part of it for the one list: without the Brain keeper's (its brain has a row for those), and by the rule of the
 * nav's mark: a state line only where the person runs bots, and none that is only told.
 */
export const botNeedsForList = (view: BotsView): BotNeed[] =>
  botNeeds(view, view.settings.enabled ? waitingForYou(view) : []).filter(
    (n) => !n.keeper && n.tone !== 'calm',
  );
