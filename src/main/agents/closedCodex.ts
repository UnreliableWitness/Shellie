import { AGENTS } from '../../shared/agents';
import { errorMessage } from '../../shared/errors';
import { BotCallFailed, botProcess, BotWentQuiet } from '../bots/opencodeBot';
import { sessionMeter } from '../budget/codexSessions';
import type { Platform } from '../platform/Platform';
import type { Sized } from '../pricing/requests';
import { codexListener } from './codexOutput';
import { fileTools, type Tool } from './fileTools';
import type { FolderRules } from './folderRules';
import { LINE_MAX, type runWithInput } from './run';
import { startToolServer, type ToolServer } from './toolServer';

const NAME = AGENTS.codex.tab;

/** The environment variable in which Codex finds the secret of Shellie's tools. */
export const TOOLS_TOKEN = 'SHELLIE_TOOLS_TOKEN';

/** All that Codex could do by itself. */
const OFF = [
  'shell_tool',
  'unified_exec',
  'apps',
  'plugins',
  'hooks',
  'multi_agent',
  'multi_agent_v2',
  'image_generation',
  'browser_use',
  'computer_use',
  'goals',
  'view_image',
  'skill_mcp_dependency_install',
];
/** A line can hold a whole file, and is only understood whole. */
const WHOLE_LINE_MAX = 16 * 1024 * 1024;
/** Codex begins a new session when it is asked to go on with a name it does not know, but not with an id. */
const SESSION_ID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
/** Between two looks at what the run used so far. */
const USING_MS = 4000;

/**
 * The arguments of a run that has only Shellie's tools, or none. The person's own settings are left out, and what is set here
 * holds for this run alone. Values stand in single quotes: double ones do not survive npm's `.cmd` file on Windows.
 */
export function closedCodexArgs(o: {
  model: string;
  /** Where Shellie serves its tools; null for a run without tools. */
  url: string | null;
  /** The session to go on with. */
  resume?: string | null;
}): string[] {
  if (!/^\w[\w.-]*$/.test(o.model))
    throw new BotCallFailed('Not a Codex model');
  const goesOn = typeof o.resume === 'string';
  if (goesOn && !SESSION_ID.test(o.resume!))
    throw new BotCallFailed('Not a Codex session');
  const settings = [
    "approval_policy='never'",
    'project_doc_max_bytes=0',
    'skills.include_instructions=false',
    // Leaves out Codex's notice of what is closed to its own tools: a model that believes it does not try Shellie's. Its
    // `<environment_context>` still lists the denied folders, which is why `howToReachFiles` is needed.
    'include_permissions_instructions=false',
    // Codex's own edit tool cannot be switched off. With nothing to read or write it is always refused.
    "default_permissions='closed'",
    "permissions.closed.filesystem={':minimal'='read',':tmpdir'='deny',':slash_tmp'='deny'}",
    // Required: without Shellie's tools the run does not start.
    ...(o.url === null
      ? []
      : [
          `mcp_servers.shellie={url='${o.url}',bearer_token_env_var='${TOOLS_TOKEN}',required=true,default_tools_approval_mode='approve'}`,
        ]),
    // What `--no-subagents` says, which `exec resume` does not know.
    ...(goesOn ? ['agents.enabled=false'] : []),
  ];
  return [
    'exec',
    ...(goesOn ? ['resume', o.resume!] : []),
    '--json',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    ...(goesOn ? [] : ['--no-subagents']),
    ...OFF.flatMap((f) => ['--disable', f]),
    '--web-search',
    'disabled',
    '-m',
    o.model,
    ...settings.flatMap((s) => ['-c', s]),
    // The prompt comes on stdin.
    '-',
  ];
}

/** What stands before the prompt: how the model gets at files, by the names Codex gives Shellie's tools. */
const howToReachFiles = (tools: { name: string }[]): string =>
  `Files here are reached only with these tools: ${tools.map((t) => `mcp__shellie__${t.name}`).join(', ')}. What Codex says about its own sandbox does not apply to them: each tool says so itself when a path is not open to it.`;

/** What a run can reach. One without rules has no tools at all, so extra ones belong only to a run with rules. */
type Reach =
  | {
      rules: FolderRules;
      /** Tools beside the file tools. They keep to the folders by themselves: `rules` do not hold them. */
      extraTools?: Tool[];
    }
  | { rules: null; extraTools?: undefined };

/**
 * One Codex run without a person that can only use Shellie's tools, held to `rules`. Codex's own tools are off, and a run that uses one anyway is ended. Throws `BotCallFailed`.
 */
export async function closedCodex(
  d: {
    platform: Pick<Platform, 'codexCommand'>;
    /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
    run: typeof runWithInput;
    /** Codex's own folder, where it keeps the session. Shellie only reads there. */
    home: string;
    /** For tests only: points Codex at a stand-in for the model. */
    extraArgs?: string[];
  },
  o: {
    model: string;
    /** Where Codex runs. The ledger tells by it whose session it is. */
    cwd: string;
    prompt: string;
    timeoutMs: number;
    quietMs?: number;
    /** The session to go on with. */
    resume?: string | null;
    signal: AbortSignal;
    /** The session, once, as soon as Codex names it: a run that fails has a cost too. */
    onSession?: (id: string) => void;
    /** Every line Codex prints; a very long one is cut. */
    onLine?: (line: string) => void;
    /** All requests of the run so far, now and then, and once more when it ended, well or not. */
    onUsing?: (requests: Sized[]) => void;
  } & Reach,
): Promise<{ sessionId: string | null; text: string; requests: Sized[] }> {
  const heard = codexListener(o.rules !== null);
  const ending = new AbortController();
  const signal = AbortSignal.any([o.signal, ending.signal]);
  let server: ToolServer | null = null;
  let prompt = o.prompt;
  if (o.rules) {
    try {
      const tools = [...fileTools(o.rules), ...(o.extraTools ?? [])];
      prompt = `${howToReachFiles(tools)}\n\n${o.prompt}`;
      server = await startToolServer({ name: 'shellie', tools, signal });
    } catch (e) {
      throw new BotCallFailed(
        `Shellie could not start its tools for ${NAME}`,
        errorMessage(e),
      );
    }
  }
  const tell = (requests: Sized[]) => {
    try {
      o.onUsing?.(requests);
    } catch (e) {
      console.error('[codex] what a run used could not be handled', e);
    }
  };
  /** Another session than the one to go on with. */
  const isOther = () =>
    typeof o.resume === 'string' &&
    heard.session !== null &&
    heard.session !== o.resume.toLowerCase();
  let isNamed = false;
  let looking: ReturnType<typeof setInterval> | undefined;
  try {
    const args = closedCodexArgs({ ...o, url: server?.url ?? null });
    args.splice(-1, 0, ...(d.extraArgs ?? []));
    const cmd = d.platform.codexCommand(undefined, args);

    let meter = o.resume ? sessionMeter(d.home, o.resume) : null;
    // A session that goes on holds what its earlier runs used too.
    const before = meter ? (await meter()).length : 0;
    const used = async () => {
      if (heard.session) meter ??= sessionMeter(d.home, heard.session);
      return meter ? (await meter()).slice(before) : [];
    };
    let told = 0;
    looking = setInterval(() => {
      void used()
        .then((requests) => {
          if (requests.length === told) return;
          told = requests.length;
          tell(requests);
        })
        // The next look, or the one at the end, reads it again.
        .catch(() => undefined);
    }, USING_MS);

    let failure: unknown = null;
    try {
      await botProcess(
        d.run,
        cmd,
        { ...cmd.env, ...(server && { [TOOLS_TOKEN]: server.token }) },
        'codex',
        {
          work: o.cwd,
          prompt,
          timeoutMs: o.timeoutMs,
          quietMs: o.quietMs,
          signal,
          lineMax: WHOLE_LINE_MAX,
          session: () => heard.session,
          // Without a network it says so for as long as it runs.
          isAlive: () => !heard.isWaiting,
          onLine: (line) => {
            heard.take(line);
            if (heard.broke || isOther()) ending.abort();
            if (!isNamed && heard.session !== null) {
              isNamed = true;
              o.onSession?.(heard.session);
            }
            o.onLine?.(line.slice(0, LINE_MAX));
          },
        },
      );
    } catch (e) {
      failure = e;
    }
    clearInterval(looking);
    const requests = await used();
    tell(requests);

    if (heard.broke) throw new BotCallFailed(heard.broke);
    if (isOther())
      throw new BotCallFailed(`${NAME} did not go on with its session`);
    const isOutOfTime =
      failure instanceof BotWentQuiet ||
      (failure instanceof BotCallFailed &&
        failure.reason.startsWith('timed out'));
    if (isOutOfTime && heard.isWaiting)
      throw new BotCallFailed(`${NAME} could not reach OpenAI`);
    // That it stopped by itself says less than what it printed.
    const isPlainStop =
      failure instanceof BotCallFailed && failure.reason === `${NAME} stopped`;
    if (failure && !(isPlainStop && heard.failed)) throw failure;
    if (heard.failed)
      throw new BotCallFailed(
        heard.failed,
        failure instanceof BotCallFailed ? failure.detail : undefined,
      );
    return { sessionId: heard.session, text: heard.text, requests };
  } finally {
    clearInterval(looking);
    await server?.close();
  }
}
