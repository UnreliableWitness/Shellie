import type { BotText } from '../../../shared/botAsk';
import {
  BOT_AGENT_LABELS,
  BOT_READS,
  botAgentOf,
  botModelName,
  type BotRead,
  type BotStart,
  type BotWrite,
} from '../../../shared/bots';
import { andList } from '../../../shared/text';
import { inWords } from './botWords';
import type { TrackerWords } from '../../../shared/trackers';

const STARTS: Record<BotStart, string> = {
  'new-work-item': 'a work item is created',
  'closed-work-item': 'a work item is closed',
  'pull-request': 'a pull request is opened or changed',
  'merged-pull-request': 'a pull request is merged',
  'failed-build': 'a build fails',
  'triaged-work-item': 'a work item was triaged',
  schedule: 'its next turn comes',
};

/** What it started on, which every bot of that start reads: "it". A schedule starts on nothing. */
const SUBJECT: Record<BotStart, BotRead | null> = {
  'new-work-item': 'work-items',
  'closed-work-item': 'work-items',
  'pull-request': 'pull-requests',
  'merged-pull-request': 'pull-requests',
  'failed-build': 'build-log',
  'triaged-work-item': 'work-items',
  schedule: null,
};

function readWords(read: BotRead, starts: BotStart): string {
  if (read === SUBJECT[starts])
    return starts === 'failed-build' ? 'its log' : 'it';
  switch (read) {
    case 'brain':
      return 'the brain';
    case 'repos':
      return 'the code';
    case 'work-items':
      return 'its work items';
    case 'pull-requests':
      return 'its merged pull requests';
    case 'build-log':
      return 'the build log';
    case 'wiki':
      return 'the wiki';
  }
}

function writeWords(write: BotWrite, tags: string[]): string {
  switch (write) {
    case 'comment':
      return 'leaves a comment on it';
    case 'tags':
      return tags.length > 0 ? `tags it ${andList(tags)}` : 'tags it';
    case 'pr-comment':
      return 'leaves comments on it';
    case 'wiki':
      return 'changes one page of the wiki';
    case 'fix':
      return 'makes a fix that waits for you';
    case 'proposal':
      return 'proposes a change to the brain';
    case 'question':
      return 'asks the team a question';
    case 'pull-request':
      return 'builds it for a person to open as a pull request';
    case 'finding':
      return 'shows what it finds to one person';
  }
}

/** The agent as the sentence names it: "Claude Code (Haiku)", "OpenCode (gpt-5)", or the one still to be chosen. */
function agentWords(model: string | null): string {
  if (model === null) return 'the agent you choose';
  const name = botModelName(model);
  return `${BOT_AGENT_LABELS[botAgentOf(model)]} (${name.split('/').pop()})`;
}

/**
 * A bot in one sentence, from what its form holds: "When a work item is created, Claude Code (Haiku) reads it and
 * the brain, and leaves a comment on it." `model`: the agent that runs it on this computer, null when none is chosen.
 */
export function botSentence(
  text: BotText,
  model: string | null,
  words: TrackerWords,
): string {
  const b = text.blocks;
  if (!b) return '';
  const subject = SUBJECT[b.starts];
  const reads = [
    ...(subject && b.reads.includes(subject) ? [subject] : []),
    ...BOT_READS.filter((r) => r !== subject && b.reads.includes(r)),
  ].map((r) => readWords(r, b.starts));
  const writes = b.writes.map((w) => writeWords(w, b.tags));
  const said = `When ${STARTS[b.starts]}, ${agentWords(model)} reads ${
    reads.length > 0 ? andList(reads) : 'nothing'
  }, and ${writes.length > 0 ? andList(writes) : 'writes nothing yet'}.`;
  return inWords(said, words);
}

/** The bot in one sentence, as the form has it now. */
export function BotSentence({
  text,
  model,
  words,
  title,
}: {
  text: BotText;
  model: string | null;
  words: TrackerWords;
  title: string;
}) {
  return (
    <section className="bot-sentence" aria-label={title}>
      <h2 className="bot-form-title">{title}</h2>
      <p className="bot-sentence-text">{botSentence(text, model, words)}</p>
    </section>
  );
}
