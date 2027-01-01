/**
 * What a brain job has on Claude Code and OpenCode beside the agent's own tools for files. It runs no command: Shellie
 * reads git's history and removes a page for it. Each run has a tool server of its own, gone when the run ends.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BrainAgent } from '../../shared/brain';
import { TOOLS_TOKEN } from '../agents/closedCodex';
import { fileTools, type Tool } from '../agents/fileTools';
import {
  closedOf,
  judge,
  realDisk,
  type FolderRules,
} from '../agents/folderRules';
import { gitFolderOf, linksBelow, type Look } from '../agents/gitFolder';
import { gitTool } from '../agents/gitTool';
import { rulePaths } from '../agents/claudeOutput';
import { closeGit, denyRulesIn } from '../agents/claudeUnattended';
import type { PersonRules } from '../agents/opencodePerson';
import {
  AGENT,
  DENY_OPENCODE,
  denyFiles,
  onlyTools,
} from '../agents/opencodeUnattended';
import { startToolServer, type ToolServer } from '../agents/toolServer';
import { nameIn } from '../../shared/claudeProtected';
import { errorMessage } from '../../shared/errors';
import { toRel } from '../paths';
import { brainCodexRules } from './codexBrain';
import { insteadOfCommands, PAGE_NAMES } from './skillText';
import {
  brainOpencodePermission,
  INSTRUCTION_FILES,
  JOB_CLOSED,
  JOB_NEVER_WRITES,
  JOB_ONLY_READS,
} from './templates';

/** What each agent calls the server. OpenCode has those of the person beside it, so there no person can have one like it. */
const SERVER: Record<BrainAgent, string> = {
  claude: 'shellie',
  opencode: AGENT,
};
const OWN_TOOLS = ['git_read', 'remove_file'];
/** The name that each agent gives a tool of the server. */
const nameOn: Record<BrainAgent, (tool: string) => string> = {
  claude: (tool) => `mcp__${SERVER.claude}__${tool}`,
  opencode: (tool) => `${SERVER.opencode}_${tool}`,
};

/** What an agent is told about them, and about the names of pages. */
export const jobNote = (agent: BrainAgent): string =>
  `${insteadOfCommands({
    git: nameOn[agent]('git_read'),
    remove: nameOn[agent]('remove_file'),
  })} ${PAGE_NAMES}`;

export type JobTools = Pick<
  ToolServer,
  'url' | 'token' | 'wasFound' | 'close'
> & {
  /** Whether git told what changed. */
  toldChanges: () => boolean;
  /** Why git refused the last call; null when it did not, was not asked, or told what changed before. */
  whyNothing: () => string | null;
};

/** Starts the tools of one job. It throws when that fails: a job never runs without them. */
export async function startJobTools(
  dir: string,
  signal: AbortSignal,
  /** What is closed to the agent's own tools by its own rules, so these keep to it too. */
  own: Pick<FolderRules, 'closed' | 'isClosed'> = {},
): Promise<JobTools> {
  let isTold = false;
  let why: string | null = null;
  try {
    const brains = brainCodexRules(dir);
    const rules: FolderRules = {
      ...brains,
      ...own,
      closed: [...(brains.closed ?? []), ...(own.closed ?? [])],
    };
    const git = gitTool(rules);
    const gitRead: Tool = {
      ...git,
      call: async (args, s) => {
        const said = await git.call(args, s);
        if ('text' in said && said.isError) why = said.text;
        else {
          why = null;
          const words = (args as { args: string[] }).args;
          isTold ||=
            ['diff', 'show'].includes(words[0]!) ||
            words.some((w) => w.includes('..'));
        }
        return said;
      },
    };
    const server = await startToolServer({
      name: SERVER.claude,
      tools: [
        gitRead,
        ...fileTools(rules).filter((t) => t.name === 'remove_file'),
      ],
      signal,
    });
    return {
      ...server,
      toldChanges: () => isTold,
      whyNothing: () => (isTold ? null : why),
    };
  } catch (e) {
    throw new Error(
      `Shellie could not start its tools for this job (${errorMessage(e)})`,
      { cause: e },
    );
  }
}

/** The proxy of a company is not for this computer's own address, or the agent does not find the tools. */
export function pastProxy(env: Record<string, string>): Record<string, string> {
  const all: Record<string, string | undefined> = { ...process.env, ...env };
  const said = all.NO_PROXY || all.no_proxy;
  const hosts =
    said === '*' ? said : [said, '127.0.0.1'].filter(Boolean).join(',');
  return { NO_PROXY: hosts, no_proxy: hosts };
}

/** The tool server for Claude Code. The secret is in the run's environment, so it is in no file and no list of processes. */
export const claudeServers = (tools: Pick<JobTools, 'url'>) => ({
  mcpServers: {
    [SERVER.claude]: {
      type: 'http',
      url: tools.url,
      headers: { Authorization: `Bearer \${${TOOLS_TOKEN}}` },
      // Without it Claude Code would make the model search for them first.
      alwaysLoad: true,
    },
  },
});

/**
 * The settings of a brain job on Claude Code: what no job does, what its folder closes and the job's own rules. The brain's
 * own copy is not read.
 */
export async function claudeJobSettings(
  dir: string,
  own?: { permissions: { deny: string[] } },
  /** That of the run. */
  env?: Record<string, string>,
): Promise<object> {
  return {
    // No job runs a command, one that a skill holds included.
    disableSkillShellExecution: true,
    permissions: {
      blockWritesOutsideWorkingDirectories: true,
      allow: OWN_TOOLS.map(nameOn.claude),
      deny: [
        ...new Set([
          // `Edit` is the rule for every tool that changes a file.
          ...[
            ...JOB_CLOSED,
            // By their whole path: the name alone would close a page of that name too.
            ...rulePaths(dir).flatMap((d) =>
              JOB_ONLY_READS.map((p) => `${d}/${p}`),
            ),
            ...JOB_NEVER_WRITES.flatMap((n) => [`**/${n}`, `**/${n}/**`]),
          ].map((p) => `Edit(${p})`),
          ...closeGit(),
          ...(await denyRulesIn(dir, env)),
          ...(own?.permissions.deny ?? []),
        ]),
      ],
    },
  };
}

/** What an ordinary job may write on OpenCode. In its rules `*` also stands for `/`, and the last rule that fits wins. */
const jobEdit = () => ({
  ...brainOpencodePermission().edit,
  // From the folder of the brain.
  ...Object.fromEntries(JOB_ONLY_READS.map((p) => [p, 'deny' as const])),
  // All of these are files. In another letter case the write guard refuses them.
  ...denyFiles(JOB_NEVER_WRITES.filter((n) => !/^(\.|opencode)/.test(n))),
  // The other names, whatever their letter case. No page has such a name.
  '.*': 'deny',
  '*/.*': 'deny',
  ...DENY_OPENCODE,
});

/** The inline config of an OpenCode job: its own rules, held to what the person closes, and Shellie's tools. */
export function opencodeJobConfig(
  tools: Pick<JobTools, 'url' | 'token'> | null,
  /** The rights of a job that has its own: those are to read only. Left out, those of an ordinary job. */
  own?: object,
  person?: PersonRules,
) {
  return {
    ...onlyTools(
      {
        ...(own ? { ...own, edit: 'deny' } : { edit: jobEdit() }),
        bash: 'deny',
        // No job works with helpers.
        task: 'deny',
      },
      person,
      own ? [] : OWN_TOOLS.map(nameOn.opencode),
    ),
    ...(tools && {
      mcp: {
        [SERVER.opencode]: {
          type: 'remote',
          url: tools.url,
          headers: { authorization: `Bearer ${tools.token}` },
          oauth: false,
          timeout: 60_000,
        },
      },
    }),
  };
}

/** Why the history of a brain cannot be read, for a job that is about what changed; null when it can. */
export async function whyNoHistory(dir: string): Promise<string | null> {
  const found = await gitFolderOf(await fs.realpath(dir));
  return 'why' in found ? found.why : null;
}

/** Made by programs on this computer and never shared or written by a job. */
const NOT_SHARED = ['.mirror', '.opencode/node_modules'];

/**
 * Why a job may not write in a brain because of a link in it; null when there is none. A job stays in the brain, so nothing
 * in it may lead elsewhere. No link is followed.
 */
export async function whyLinked(
  dir: string,
  look?: Look,
): Promise<string | null> {
  const root = await fs.realpath(dir);
  const rules = brainCodexRules(root);
  const closed = closedOf(rules);
  const isOpen = async (use: 'read' | 'write', file: string) =>
    (await judge(rules, use, file, realDisk, closed)).ok;
  const skip = (at: string) =>
    path.basename(at).toLowerCase() === '.git' ||
    NOT_SHARED.includes(toRel(root, at));
  for await (const link of linksBelow(root, look, skip)) {
    const name = toRel(root, link);
    if (!(await isOpen('read', link)))
      return `This brain has a link that leads outside it: ${name}. Remove it, and the job can run.`;
    // By a name that is closed itself a job writes nothing: a person's CLAUDE.md can lead to their AGENTS.md.
    if (nameIn(INSTRUCTION_FILES, [path.basename(link)])) continue;
    // One that lies where a job may not write opens nothing.
    if (
      !(await isOpen('write', link)) &&
      (await isOpen('write', path.join(path.dirname(link), 'x')))
    )
      return `This brain has a link that leads to something only Shellie changes: ${name}. Remove it, and the job can run.`;
  }
  return null;
}
