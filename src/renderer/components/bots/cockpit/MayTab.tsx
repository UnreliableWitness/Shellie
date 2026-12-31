import { useState, type ReactNode } from 'react';
import { FIX_PROTECTED_WORDS } from '../../../../shared/botFix';
import { blocksOf } from '../../../../shared/bots';
import {
  BOT_TAGS,
  customTags,
  IMPLEMENTER_MARKS,
  IMPLEMENTER_TAGS,
  KEEPER_TAGS,
} from '../../../../shared/botTags';
import type { BotCard, BotsView } from '../../../../shared/botView';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { ConfirmBar } from '../../ui';
import { Refused } from '../BotBits';
import { forTheTeam, switchedOnTop } from '../botWords';
import { trackerWords } from '../../../../shared/trackers';
import { useBotActions } from '../useBotActions';
import { BUILD_MAY, BUILD_NEVER, NotALockedRoom } from './implementerMay';
import { LiveOrPractising } from './LiveOrPractising';

const READS = {
  brain: (v: BotsView) => `The ${v.brain?.name ?? 'project'} brain`,
  repos: () => 'The project’s repositories, as they are on their main branch',
  'work-items': (v: BotsView) => {
    const w = trackerWords(v);
    return `The ${w.item}, its comments and other ${w.items}`;
  },
  'pull-requests': (v: BotsView) =>
    `The merged pull requests linked to the ${trackerWords(v).item}`,
  'build-log': () => 'The log of the steps that failed',
  wiki: (v: BotsView) =>
    `The pages of the project’s wiki in ${trackerWords(v).tracker}`,
} as const;

const MERGED_READS = {
  ...READS,
  repos: () => 'The pull request’s repository, as it is after the merge',
  'work-items': (v: BotsView) =>
    `The ${trackerWords(v).items} the pull request is linked to`,
  'pull-requests': () =>
    'The pull request: its title, description and what it brought',
  wiki: (v: BotsView) =>
    v.provider === 'github'
      ? 'The pages of the wiki of the pull request’s repository'
      : READS.wiki(v),
} as const;

const PR_READS = {
  ...READS,
  repos: () => 'The pull request’s repository, as the pull request has it',
  'work-items': (v: BotsView) =>
    `The ${trackerWords(v).items} the pull request is linked to`,
  'pull-requests': () => 'The pull request: its title, description and change',
} as const;

const BUILD_READS = {
  ...READS,
  repos: () => 'The repository, at the commit the build ran on',
} as const;

const Tag = ({ children }: { children: string }) => (
  <span className="tag tag-muted">{children}</span>
);

/** The tag a bot sets so it never reads an item twice: what it is for, and its name, quietly, for whoever looks for it. */
const ReadMark = ({ done }: { done: string }) => (
  <>
    A tag so it never reads the same item twice{' '}
    <span className="muted small mono">({done})</span>
  </>
);

type May = {
  reads: ReactNode[];
  writes: ReactNode[];
  never: ReactNode[];
  /** When and where it runs, and in whose name it writes. */
  runs: ReactNode[];
  /** For a bot that does more than write: other heads for the last two, and what is said under what it never does. */
  heads?: { writes: string; never: string };
  note?: ReactNode;
};

/** What a bot may and may not do, in the words the person agrees to: read from its blocks, whichever bot it is. */
function mayOf(view: BotsView, card: BotCard): May {
  const bot = card.bot;
  const blocks = blocksOf(bot);
  const words = trackerWords(view);
  const github = view.provider === 'github';
  if (bot.kind === 'auditor')
    return {
      reads: blocks.reads.map((r) => READS[r](view)),
      writes: [
        'Findings, which stay on the computer that runs it',
        'A page in the brain with your answer, only when you say that a finding is fine and choose to save it there',
      ],
      never: [
        `Write anything in ${words.tracker}`,
        'Change code, or the brain by itself',
        'Run commands or use the web',
        'Show your colleagues what it found',
      ],
      runs: [
        'Every day, week or month, as you choose on its page, on one part of the code at a time',
        'Only when no other bot has work',
        'On one computer for the whole team: the one its page in the brain names. A colleague can take it over, and starts with an empty list',
      ],
    };
  if (blocks.starts === 'failed-build')
    return {
      reads: blocks.reads.map((r) => BUILD_READS[r](view)),
      writes: [
        'A fix: a change to the code in a copy of the repository, kept as one commit on the computer that ran it',
        'A mark on the build, so no computer fixes it twice',
      ],
      never: [
        'Push, merge or open a pull request: you do, or you discard',
        `Change ${FIX_PROTECTED_WORDS}`,
        'Run commands, tests or the build, or use the web',
        'Fix a build twice, or a branch more than twice a day',
        `Act on a pull request by someone outside the project’s team in ${words.tracker}: its author controls the code and the log`,
      ],
      runs: [
        `When a build of a main branch in ${view.project}, or of a pull request by a member of the project’s team, fails, and no newer build of it is there`,
        `On a computer that has the build’s repository in Shellie, with a ${github ? 'sign-in' : 'token'} that can read builds and ${github ? 'who is on the project’s team' : 'the project’s teams (Build: Read, Project and Team: Read)'}`,
        'The fix waits on the computer that made it, for that colleague only. Code never goes into the brain',
      ],
    };
  if (blocks.starts === 'merged-pull-request')
    return {
      reads: blocks.reads.map((r) => MERGED_READS[r](view)),
      writes: [
        `One change to one page of ${github ? 'the wiki of the pull request’s repository' : 'the project’s wiki'}: a passage replaced, a passage added at the end, or one new page`,
        'A mark in the pull request’s repository, so no computer reads it twice',
      ],
      never: [
        'Change more than one page per pull request',
        'Delete, move or rename a page',
        'Write over a page someone saved while it worked: nothing is saved then',
        'Comment on the pull request, or change code',
        'Run commands or use the web',
      ],
      runs: [
        `When a pull request in ${view.project} is ${github ? 'merged' : 'completed'}, once per pull request. ${github ? 'Ones closed without merging' : 'Abandoned ones'} are left alone`,
        `On a computer that has the pull request’s repository in Shellie, with a ${github ? 'sign-in' : 'token'} that can change the wiki and make the mark${github ? '' : ' (Wiki: Read & write, Code: Read & write)'}`,
        'The page’s history names the bot, the pull request and whose computer ran it, under that colleague’s name. A change can be taken back there',
      ],
    };
  if (blocks.starts === 'pull-request')
    return {
      reads: blocks.reads.map((r) => PR_READS[r](view)),
      writes: [
        'One summary on the pull request',
        'Up to ten comments, each on a line of the change',
        'On a later version, only what is new: up to three comments and a short summary, or nothing',
        'A mark on the version, so it never reads it twice',
      ],
      never: [
        'Approve, reject or vote on the pull request',
        github
          ? 'Change code, push or merge it'
          : 'Change code, push, merge or complete it',
        'Run commands or use the web',
        'Read a version twice, or say the same thing again',
      ],
      runs: [
        `When a pull request in ${view.project} is opened or gets new commits, is not a draft, and this bot has not read that version`,
        'It waits until nobody pushed for 10 minutes; after a review, 30 minutes, then 2 hours',
        'On a computer that has the pull request’s repository in Shellie',
        'In the name of whoever’s computer ran it, and the summary says so',
      ],
    };
  const reads = blocks.reads.map((r) => READS[r](view));
  const never = (item: string) => [
    'Change code, fields, state or who it is assigned to',
    'Run commands or use the web',
    item,
  ];
  if (bot.kind === 'keeper')
    return {
      reads,
      writes: [
        'One proposal or one question, kept in the brain for a person to answer',
        <ReadMark key="mark" done={KEEPER_TAGS.done} />,
      ],
      never: [
        'Change the brain itself, code, fields, state or comments',
        'Run commands or use the web',
        'Check an item it has checked before',
      ],
      runs: [
        `When a closed ${words.item} in ${view.project} has a merged pull request or a real discussion, and this bot has not read it yet`,
        'In the name of whoever’s computer ran it: the proposal names them, and the tag is set in their name',
      ],
    };
  if (bot.kind === 'implementer')
    return {
      reads,
      writes: [
        `One comment on the ${words.item} with up to five questions, when something is not clear. At most three times, and then one that leaves it to a person`,
        <>
          Its tags: <Tag>{IMPLEMENTER_TAGS.claim}</Tag> while it reads,{' '}
          <Tag>{IMPLEMENTER_MARKS.asked}</Tag> while it waits for a reply,{' '}
          <Tag>{IMPLEMENTER_MARKS.clear}</Tag> when it can be built,{' '}
          <Tag>{IMPLEMENTER_MARKS.working}</Tag> while it builds,{' '}
          <Tag>{IMPLEMENTER_TAGS.done}</Tag> when the pull request is open or
          somebody took over, and <Tag>{IMPLEMENTER_TAGS.failed}</Tag> when it
          is left to a person
        </>,
        ...BUILD_MAY,
      ],
      never: [
        ...BUILD_NEVER,
        'Asks again while its questions wait for a reply',
        'Runs commands, uses the web or changes the item’s fields while it checks whether an item is clear',
      ],
      heads: { writes: 'It may', never: 'It never' },
      note: <NotALockedRoom model={card.agent.model} />,
      runs: [
        `When a bug, task or issue in ${view.project}, made after the bot was added, is triaged as size S or M, without a high risk, and nobody is working on it`,
        'Again when somebody replies to its questions, once they are quiet for 5 minutes',
        `On a computer that has all of the project’s repositories to work in, and only when they and ${github ? 'the repository of the issue' : 'the project'} are private`,
        'It builds only on a computer where somebody allowed that, with an agent that can build, and at most one item a day there while it practises',
        'In the name of whoever’s computer ran it: the comments, the tags and the pull request are in their name',
      ],
    };
  const when =
    blocks.starts === 'new-work-item'
      ? `When a new ${words.item} in ${view.project} is there that this bot has not read yet`
      : `When there is a closed ${words.item} in ${view.project} that this bot has not read yet`;
  if (bot.kind === 'triage')
    return {
      reads,
      writes: [
        `One comment on the ${words.item}`,
        <>
          Three tags: <Tag>{BOT_TAGS.done}</Tag> <Tag>size-…</Tag>{' '}
          <Tag>risk-…</Tag>
        </>,
      ],
      never: never('Touch an item it has triaged before'),
      runs: [
        when,
        'In the name of whoever’s computer ran it, and the comment says so',
      ],
    };
  const comments = blocks.writes.includes('comment');
  return {
    reads,
    writes: [
      ...(comments ? [`One comment on the ${words.item}`] : []),
      ...(blocks.tags.length > 0
        ? [
            <span key="tags" className="bot-rail-tags">
              {blocks.tags.length === 1 ? 'Its tag:' : 'Its tags:'}{' '}
              {blocks.tags.map((t) => (
                <Tag key={t}>{t}</Tag>
              ))}
            </span>,
          ]
        : []),
      <ReadMark key="mark" done={customTags(card.asId ?? bot.id).done} />,
    ],
    never: never('Check an item it has checked before'),
    runs: [
      when,
      comments
        ? 'In the name of whoever’s computer ran it, and the comment says so'
        : 'In the name of whoever’s computer ran it: the tags are set in their name',
    ],
  };
}

/** What a bot may read, may write and can never do, a list each. `more`: also when and where it runs, and as whom. */
export function BotMay({
  view,
  card,
  more = true,
  cards = false,
}: {
  view: BotsView;
  card: BotCard;
  more?: boolean;
  /** Each list on a card of its own. */
  cards?: boolean;
}) {
  const may = mayOf(view, card);
  const never = may.heads?.never ?? 'It can never';
  const lists: [string, ReactNode[]][] = [
    ['It may read', may.reads],
    [may.heads?.writes ?? 'It may write', may.writes],
    [never, may.never],
    ...(more
      ? ([['When, where and in whose name', may.runs]] as [
          string,
          ReactNode[],
        ][])
      : []),
  ];
  return (
    <div className="bot-may">
      {lists.map(([title, items]) => (
        <section
          key={title}
          aria-label={title}
          className={cards ? 'card bot-may-card' : undefined}
        >
          <h3>{title}</h3>
          <ul>
            {items.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
          {title === never && may.note}
        </section>
      ))}
    </div>
  );
}

/**
 * Live or practising, which is the team's: said here, and changed here where the top of the page has no button for it,
 * as when this computer does not run the bot.
 */
function TeamState({
  project,
  view,
  card,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
}) {
  const actions = useBotActions(project);
  const shadow = card.bot.shadow === true;
  return (
    <section aria-label="Live or practising" className="bot-remove">
      <span>
        {forTheTeam(card)}{' '}
        {shadow
          ? 'It does the real work and posts nothing.'
          : 'It posts what it finds, on every computer that allowed it.'}
      </span>
      {!switchedOnTop(view, card) && (
        <LiveOrPractising
          key={String(shadow)}
          project={project}
          botId={card.bot.id}
          shadow={shadow}
          builds={card.bot.kind === 'implementer'}
          actions={actions}
        />
      )}
      <Refused why={actions.error} />
    </section>
  );
}

/** Taking the bot out of the project, for the whole team. It asks once more, and leads to the Bots page. */
function Remove({ project, card }: { project: string; card: BotCard }) {
  const { id, name } = card.bot;
  const { run, busy, error } = useBotActions(project);
  const [asking, setAsking] = useState(false);
  const remove = async () => {
    let expected = false;
    const ok = await run(async () => {
      expected = (await api().invoke('bot:remove', project, id)).expected;
    });
    if (!ok) return setAsking(false);
    const { screen, go, notify } = useStore.getState();
    if (expected)
      notify(
        'info',
        `${name} is removed. The project’s page in the brain still expects it: untick it there, in the brain’s Project view.`,
      );
    // Its page is gone; someone who went elsewhere meanwhile stays there.
    if (screen.kind === 'bot' && screen.botId === id) go({ kind: 'bots' });
  };
  return (
    <section aria-label="Remove from the project" className="bot-remove">
      {asking ? (
        <ConfirmBar
          message={`Remove ${name} for the whole team?`}
          details="Its page leaves the project’s brain, so it stops on every computer. A run that is going here stops too, and your draft, agent and OK for it go. Its past runs and what they cost stay."
          confirmLabel="Remove for everyone"
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setAsking(false)}
        />
      ) : (
        <>
          <button type="button" className="btn" onClick={() => setAsking(true)}>
            Remove from the project
          </button>
          <span className="muted small">
            For the whole team. To stop it on this computer only, use Turn off
            here.
          </span>
        </>
      )}
      <Refused why={error} />
    </section>
  );
}

/** What the bot may and can never do, and taking it out of the project. */
export function MayTab({
  project,
  view,
  card,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
}) {
  return (
    <>
      <BotMay view={view} card={card} cards />
      {card.bot.kind !== 'auditor' && (
        <TeamState project={project} view={view} card={card} />
      )}
      <Remove project={project} card={card} />
    </>
  );
}
