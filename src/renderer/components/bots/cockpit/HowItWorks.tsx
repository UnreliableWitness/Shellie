import type { ReactNode, Ref } from 'react';
import {
  readMenu,
  START_MENU,
  WRITE_MENU,
  type MenuWrite,
} from '../../../../shared/botMenu';
import { blocksOf, botModelLabel, type BotPage } from '../../../../shared/bots';
import type { BotCard, BotsView } from '../../../../shared/botView';
import { andList } from '../../../../shared/text';
import { useStore, type BotQuestion } from '../../../store';
import { AgentPicker } from '../AgentPicker';
import { startsWhen } from '../BotTable';
import { inWords, trackerWords, type TrackerWords } from '../botWords';

type Step = { what: string; more: string };

/** What the four steps say of a bot; the third, its agent, is not among them. */
export function stepsOf(
  bot: Pick<BotPage, 'kind' | 'blocks'>,
  w: TrackerWords,
): { starts: Step; reads: Step; writes: Step } {
  const b = blocksOf(bot);
  const names = b.reads.map((r, i) => {
    const name = readMenu(r, b.starts).name;
    return i === 0 ? name : name.charAt(0).toLowerCase() + name.slice(1);
  });
  const tags = `Its tags: ${b.tags.join(', ')}.`;
  // What only the bots Shellie brought itself do is not on the menu.
  const own =
    bot.kind === 'triage'
      ? {
          more: START_MENU[b.starts].when,
          writes: {
            what: 'One comment and three tags',
            more: 'The tags say how big it is, how risky, and that it was read.',
          },
        }
      : bot.kind === 'keeper'
        ? {
            more: 'Once on every work item closed after the bot was added, when it has a merged pull request or a real discussion.',
            writes: {
              what: 'One proposal or one question for the brain',
              more: 'It waits for a person to answer. The brain changes only when someone accepts it.',
            },
          }
        : bot.kind === 'implementer'
          ? {
              more: 'Once a bug, task or issue is triaged as size S or M, without a high risk, and nobody is working on it. And again when somebody replies to its questions.',
              writes: {
                what: 'Questions and tags',
                more: 'Up to five questions in one comment, when something is not clear. The tags say what it found. It builds nothing yet.',
              },
            }
          : null;
  const writes = b.writes as MenuWrite[];
  const says = own ?? {
    more: START_MENU[b.starts].when,
    writes: {
      what: andList(
        writes.map((x, i) => {
          const name = WRITE_MENU[x].name;
          return i === 0 ? name : name.charAt(0).toLowerCase() + name.slice(1);
        }),
      ),
      more: writes
        .map((x) => (x === 'tags' ? tags : WRITE_MENU[x].what))
        .join(' '),
    },
  };
  return {
    starts: { what: startsWhen(bot, w), more: inWords(says.more, w) },
    reads: {
      what: inWords(andList(names), w),
      more: 'Nothing else: it cannot use the web or run commands.',
    },
    writes: {
      what: inWords(says.writes.what, w),
      more: inWords(says.writes.more, w),
    },
  };
}

function StepCard({
  n,
  title,
  step,
  onChange,
}: {
  n: number;
  title: string;
  step: Step;
  /** Opens the bot's form on this step; left out for a bot whose steps are Shellie's. */
  onChange?: () => void;
}) {
  return (
    <li className="card bot-step">
      <span className="muted small">
        {n}. {title}
      </span>
      <strong>{step.what}</strong>
      <span className="muted small">{step.more}</span>
      {onChange && (
        <button
          type="button"
          className="link bot-step-change"
          aria-label={`Change: ${title.toLowerCase()}`}
          onClick={onChange}
        >
          Change
        </button>
      )}
    </li>
  );
}

/** What the bot does from start to end, in four steps. The third is this computer's to choose; the rest is the team's. */
export function HowItWorks({
  project,
  view,
  card,
  asksOk,
  agentRef,
  onEditOpen,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
  /** The card that asks for the OK has the pickers, so they are not here too. */
  asksOk: boolean;
  agentRef: Ref<HTMLLIElement>;
  /** An edit of the job by hand is open: Change goes there, as leaving the page would lose it. */
  onEditOpen: (() => void) | null;
}) {
  const go = useStore((s) => s.go);
  const bot = card.bot;
  // Only a bot made of blocks is changed on its form, on the question of that step.
  const change = (at: BotQuestion) =>
    bot.kind === 'custom'
      ? () =>
          onEditOpen
            ? onEditOpen()
            : go({ kind: 'bot-edit', botId: bot.id, at })
      : undefined;
  const steps = stepsOf(bot, trackerWords(view));
  const agent: ReactNode = asksOk ? (
    <>
      <strong>
        {card.agent.model ? botModelLabel(card.agent.model) : 'None yet'}
      </strong>
      <span className="muted small">You choose it above.</span>
    </>
  ) : (
    <AgentPicker project={project} view={view} botId={bot.id} from="cockpit" />
  );
  return (
    <section aria-label="How it works" className="bots-section">
      <h2 className="home-band-title">How it works</h2>
      <ol className="bot-steps">
        <StepCard
          n={1}
          title="It starts when"
          step={steps.starts}
          onChange={change('starts')}
        />
        <StepCard
          n={2}
          title="It reads"
          step={steps.reads}
          onChange={change('reads')}
        />
        <li
          ref={agentRef}
          tabIndex={-1}
          className="card bot-step is-yours"
          aria-label="This agent does the job"
        >
          <span className="muted small">3. This agent does the job</span>
          {agent}
        </li>
        <StepCard
          n={4}
          title="It writes"
          step={steps.writes}
          onChange={change('writes')}
        />
      </ol>
      <p className="muted small">
        The agent is your choice, for this computer only. The rest is the same
        for the whole team
        {bot.kind === 'custom'
          ? '. Change makes a draft only you see; saving it changes the bot for everyone.'
          : `. When ${bot.name} starts, what it reads and what it writes is fixed by Shellie.`}
      </p>
    </section>
  );
}
