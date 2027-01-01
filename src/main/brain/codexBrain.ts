import { whyNoCodex } from '../../shared/agents';
import type { BrainJobKind } from '../../shared/brain';
import { closedCodex, otherModels } from '../agents/closedCodex';
import type { Tool } from '../agents/fileTools';
import type { FolderRules } from '../agents/folderRules';
import { gitTool } from '../agents/gitTool';
import type { runWithInput } from '../agents/run';
import type { CodexHere } from '../bots/codexHere';
import { BotCallFailed } from '../bots/opencodeBot';
import type { Platform } from '../platform/Platform';
import { codexModels } from '../services/codexModels';
import type { RelateInput } from './project/relateAgent';
import { SECRET_PATHS } from './project/secretPaths';
import {
  argumentOf,
  insteadOfCommands,
  PAGE_NAMES,
  skillText,
} from './skillText';
import {
  JOB_CLOSED,
  JOB_NEVER_WRITES,
  JOB_ONLY_READS,
  SKILLS,
} from './templates';

/**
 * What a job may touch in the brain at `dir`: all of it to read, and to write and remove what Shellie does not keep to
 * itself. For Shellie's own tools: all that Codex has, and `remove_file` and `git_read` on the other agents.
 */
export const brainCodexRules = (dir: string): FolderRules => ({
  base: dir,
  read: [dir],
  write: [dir],
  neverWrite: JOB_NEVER_WRITES,
  closed: [{ folder: dir, write: [...JOB_CLOSED, ...JOB_ONLY_READS] }],
  canRemove: true,
});

/** What a question may touch in the brain at `dir`: all of it, to read. */
export const askCodexRules = (dir: string): FolderRules => ({
  base: dir,
  read: [dir],
  write: [],
});

/**
 * What a relate job may touch: the brain and the repositories on this computer, to read. What may hold a secret is
 * closed in all of them, as on OpenCode.
 */
export function relateCodexRules(dir: string, input: RelateInput): FolderRules {
  const read = [dir, ...input.flatMap((r) => (r.folder ? [r.folder] : []))];
  return {
    base: dir,
    read,
    write: [],
    closed: read.map((folder) => ({ folder, read: SECRET_PATHS })),
  };
}

type Kind = BrainJobKind | 'ask';

/** What a run of a kind has: no tools, those that read, or all of them. */
const toolsOf = (kind: Kind): 'none' | 'reading' | 'all' =>
  ['link', 'ways', 'steps'].includes(kind)
    ? 'none'
    : ['ask', 'relate'].includes(kind)
      ? 'reading'
      : 'all';

/** What a run of a kind may touch; null for one without tools. */
function rulesOf(
  kind: Kind,
  dir: string,
  repositories: RelateInput = [],
): FolderRules | null {
  if (toolsOf(kind) === 'none') return null;
  if (kind === 'ask') return askCodexRules(dir);
  if (kind === 'relate') return relateCodexRules(dir, repositories);
  return brainCodexRules(dir);
}

/** The name Codex gives one of Shellie's tools. */
const named = (tool: string) => `mcp__shellie__${tool}`;

/** Which tool does what the skill, written for Claude Code, calls by another name. */
function toolNote(kind: Kind): string {
  const has = toolsOf(kind);
  if (has === 'none') return '';
  const same = [
    ['Read', 'read_file'],
    ['Grep', 'search_files'],
    ['Glob', 'list_files'],
    ...(has === 'all'
      ? [
          ['Write', 'write_file'],
          ['Edit', 'edit_file'],
        ]
      : []),
  ].map(([skills, own]) => `for ${skills} call ${named(own!)}`);
  return [
    `The skill names the tools of another agent: ${same.join(', ')}.`,
    `${named('search_files')} finds an exact text and not a pattern.`,
    // Codex calls the tools from a script, where `text(…)` prints a picture as its data: the model then never sees it.
    `To see a picture, show what ${named('read_file')} gives with image() and not with text(): \`image((await tools.${named('read_file')}({ path })).content.find((c) => c.type === 'image'))\`. Printed as text it is only data, and you have not seen it.`,
    ...(has === 'all'
      ? [
          insteadOfCommands({
            git: named('git_read'),
            remove: named('remove_file'),
          }),
          PAGE_NAMES,
        ]
      : []),
  ].join(' ');
}

/**
 * What Codex is asked: the brain's own skill, the argument, and which of Shellie's tools does what. `input` is as for
 * the other agents, `/<kind> <argument>`. The app's skill stands in for one that the brain does not have.
 */
export async function brainCodexPrompt(
  dir: string,
  kind: Kind,
  input: string,
): Promise<string> {
  const own = SKILLS.find((s) => s.kind === kind);
  if (!own) throw new Error('That is not a skill of a brain.');
  const argument = argumentOf(kind, input);
  const skill = (await skillText(dir, kind, argument, own.content))!;
  return [
    skill.text,
    argument && !skill.isFilled ? `The argument is: ${argument}` : '',
    toolNote(kind),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** What Codex runs on when nobody chose: the first model it lists. Codex has to be told one. */
async function firstModel(home: string): Promise<string> {
  const first = (await codexModels(home))?.[0];
  if (first) return first;
  throw new BotCallFailed(
    'Codex lists no models yet on this computer. Start Codex once, or choose a model for this brain.',
  );
}

/**
 * One run of Codex for a brain, that has only Shellie's tools. Throws `BotCallFailed`, whose reason `brainJobReason`
 * can read.
 */
export async function brainCodexCall(
  d: {
    platform: Pick<Platform, 'codexCommand'>;
    /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
    run: typeof runWithInput;
    codex: CodexHere;
  },
  o: {
    dir: string;
    kind: Kind;
    /** Codex's own name for the model; null: the first that Codex lists. */
    model: string | null;
    /** What relate reads beside the brain. */
    repositories?: RelateInput;
    input: string;
    timeoutMs: number;
    /** Gives the tool for git's history back, watched (`historyWatch`). */
    watch?: (git: Tool) => Tool;
    /** The session to go on with. */
    resume?: string | null;
    signal: AbortSignal;
    onLine?: (line: string) => void;
    /** The session, as soon as Codex names it: a run that fails has a cost too. */
    onSession?: (id: string) => void;
  },
): Promise<{
  result: string;
  sessionId: string | null;
  /** The model that was asked, or every other one that answered. */
  ranOn: string;
}> {
  const rules = rulesOf(o.kind, o.dir, o.repositories);
  const why = whyNoCodex(await d.codex.find());
  if (why !== null) throw new BotCallFailed(why);
  const model = o.model ?? (await firstModel(d.codex.home));
  const watch = o.watch ?? ((git: Tool) => git);
  const prompt = await brainCodexPrompt(o.dir, o.kind, o.input);
  if (o.signal.aborted) throw new BotCallFailed('stopped');
  const r = await closedCodex(
    { platform: d.platform, run: d.run, ...d.codex },
    {
      model,
      cwd: o.dir,
      prompt,
      timeoutMs: o.timeoutMs,
      // A long page can take many minutes of thinking, in which Codex prints nothing.
      quietMs: o.timeoutMs,
      resume: o.resume,
      signal: o.signal,
      onLine: o.onLine,
      onSession: o.onSession,
      ...(rules
        ? {
            rules,
            extraTools:
              toolsOf(o.kind) === 'all'
                ? (r: FolderRules) => [watch(gitTool(r))]
                : undefined,
          }
        : { rules }),
    },
  );
  const others = otherModels(r.requests, model);
  if (!r.text.trim()) throw new BotCallFailed('Codex gave no result');
  return {
    result: r.text,
    sessionId: r.sessionId,
    ranOn: others.length > 0 ? others.join(', ') : model,
  };
}
