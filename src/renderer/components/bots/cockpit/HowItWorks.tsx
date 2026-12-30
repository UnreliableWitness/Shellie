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
import { inWords } from '../botWords';
import { trackerWords, type TrackerWords } from '../../../../shared/trackers';
import { inSentence } from '../botLine';
import { TidyUp } from './TidyUp';

type Step = { what: string; more: string };

/** What the four steps say of a bot; the third, its agent, is not among them. */
function stepsOf(
  bot: Pick<BotPage, 'kind' | 'blocks'>,
  w: TrackerWords,
): { starts: Step; reads: Step; writes: Step } {
  const b = blocksOf(bot);
  const names = b.reads.map((r, i) => {
    const name = readMenu(r, b.starts).name;
    return i === 0 ? name : inSentence(name);
  });
  const tags = `Its tags: ${b.tags.join(', ')}.`;
  // What only the bots Shellie brought itself do is not on the menu.
  const own: { more: string; writes: Step; reads?: string } | null =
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
                what: 'Questions, tags and the change itself',
                more: 'Up to five questions in one comment, when something is not clear. What is clear it builds in a task on this computer, and you open the pull request.',
              },
              reads:
                'To check an item it cannot use the web or run commands. To build one it has a full terminal.',
            }
          : bot.kind === 'auditor'
            ? {
                more: START_MENU[b.starts].when,
                writes: {
                  what: 'Findings, for one person',
                  more: 'They stay on this page, on the computer that runs it. The brain gets a page only when you say that a finding is fine and save that there.',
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
          return i === 0 ? name : inSentence(name);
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
      more:
        own?.reads ?? 'Nothing else: it cannot use the web or run commands.',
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

const BUILD_STEPS = [
  {
    title: 'It checks',
    says: 'It reads the item, the brain and the code. What is not clear it asks on the item, before anything is built.',
  },
  {
    title: 'It finds out what is going on',
    says: 'Before it changes anything, it looks for the cause, makes a plan, and says what it saw. When it cannot tell, it asks on the item. The project’s ways of working are its ideas.',
  },
  {
    title: 'It builds',
    says: 'An agent works in a task of its own on this computer, as you would: it changes the code, runs the tests and commits.',
  },
  {
    title: 'Shellie checks',
    says: 'Shellie itself looks whether everything is committed on the right branch, and runs the tests. It does not take the agent’s word for it.',
  },
  {
    title: 'A fresh agent reviews',
    says: 'It did not write the code. It holds the change against every point of what done means. What it wants fixed goes back to the builder.',
  },
  {
    title: 'You open the pull request',
    says: 'You see what was built, what shows it and what nobody could check. Nothing is pushed before you press the button, unless you let it open this kind of work by itself.',
  },
];

const TIDIES =
  ' Then the agent goes over its change once, by the rule in the brain, and Shellie checks again.';

/** From a clear item to a pull request, and what a person should know before they let a bot do that. */
function HowItBuilds({ rules }: { rules: string[] }) {
  return (
    <section aria-label="How it builds" className="bots-section">
      <h2 className="home-band-title">How it builds</h2>
      <ol className="bot-steps is-six">
        {BUILD_STEPS.map((s, i) => (
          <li key={s.title} className="card bot-step">
            <strong>
              {i + 1}. {s.title}
            </strong>
            <span className="muted small">
              {s.says}
              {rules.length > 0 && s.title === 'Shellie checks' && TIDIES}
            </span>
          </li>
        ))}
      </ol>
      <div className="card bot-how-builds">
        <p>
          <strong>What it cannot do.</strong> It does not push, open or merge a
          pull request. It builds one item at a time on a computer, takes
          nothing a colleague has, and does not work where the code is public.
          With OpenCode it needs version 1.17.20 or later, and does not build in
          a repository that has an OpenCode plugin of its own.
        </p>
        <p>
          <strong>What makes it stop.</strong> After three rounds of building
          without good tests and a good review it is stuck, and says where.
          Between steps it waits for an agent of yours, for mains power and for
          its limit of the day. A pause stops it at once, and so do you: Stop
          and Take over are on the page of the build.
        </p>
        <p>
          <strong>When it goes the wrong way.</strong> Take over stops the bot
          and opens its conversation in a terminal. Say there what should be
          different, or change it yourself, and hand it back: the bot goes on
          with that. While you have it the bot waits. You can also keep it: then
          the bot is done with it and the task is yours.
        </p>
        <p>
          <strong>While it practises</strong> it builds at most one item a day
          on a computer and leaves the item as it is. What that costs is not
          billed until the result is used: you open its pull request, or keep
          the task.
        </p>
        <p>
          <strong>What goes with a task.</strong> When the bot lets go of an
          item it removes its task only if there is no work in it: no commit, no
          changed or new file, no open terminal. Files git ignores that were
          there when the task was set up, such as{' '}
          <span className="mono">node_modules</span> or a copied{' '}
          <span className="mono">.env</span>, go with it, and so does what was
          written later in folders of build results, such as{' '}
          <span className="mono">dist</span> or{' '}
          <span className="mono">coverage</span>. When Shellie cannot tell, the
          task stays.
        </p>
      </div>
    </section>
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
  const agent: ReactNode =
    card.state === 'elsewhere' ? (
      <span className="muted small">
        It is chosen on the computer that runs this bot.
      </span>
    ) : asksOk ? (
      <>
        <strong>
          {card.agent.model ? botModelLabel(card.agent.model) : 'None yet'}
        </strong>
        <span className="muted small">You choose it above.</span>
      </>
    ) : (
      <AgentPicker
        project={project}
        view={view}
        botId={bot.id}
        from="cockpit"
      />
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
          {bot.kind === 'implementer' && (
            <TidyUp
              project={project}
              botId={bot.id}
              isOn={view.beforeReview.length > 0}
              brainId={view.brain?.id ?? null}
            />
          )}
        </li>
        <StepCard
          n={4}
          title="It writes"
          step={steps.writes}
          onChange={change('writes')}
        />
      </ol>
      <p className="muted small">
        {card.state === 'elsewhere'
          ? 'This is the same for the whole team'
          : 'The agent is your choice, for this computer only. The rest is the same for the whole team'}
        {bot.kind === 'custom'
          ? '. Change makes a draft only you see; saving it changes the bot for everyone.'
          : `. When ${bot.name} starts, what it reads and what it writes is fixed by Shellie.`}
      </p>
      {bot.kind === 'implementer' && <HowItBuilds rules={view.beforeReview} />}
    </section>
  );
}
