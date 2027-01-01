import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Connection } from '../../shared/types';
import type { PageCommands } from '../../shared/repoConfig';
import type { RepoFacts, RepoInspection } from '../../shared/repoInspection';
import { readJson } from '../fsRetry';
import {
  matchConnection,
  parseAzureReposRemote,
  workingOn,
  type WorksOn,
} from './azureRepos';
import { parseGithubRemote } from '../trackers/github/remote';
import type { GitClient } from './GitClient';
import { configFileFor, DEFAULT_BRANCH_TEMPLATE } from './ShellieConfig';

const INSTALL = {
  npm: 'npm ci',
  pnpm: 'pnpm install --frozen-lockfile',
  yarn: 'yarn install --frozen-lockfile',
} as const;

type CommandFacts = Pick<RepoFacts, 'lockfile' | 'dotnet' | 'devScript'>;

/** The setup and run commands Shellie proposes for what is in a repository; null for none. */
function proposedCommands(facts: CommandFacts): PageCommands {
  const setup: string[] = [];
  if (facts.lockfile) setup.push(INSTALL[facts.lockfile]);
  if (facts.dotnet.length > 0) setup.push('dotnet restore');
  return {
    setup: setup.length > 0 ? setup : null,
    run: facts.devScript
      ? { dev: facts.devScript === 'dev' ? 'npm run dev' : 'npm start' }
      : null,
    apm: null,
  };
}

/** `proposedCommands` for a repository's folder, and whether it has agent packages of its own (`apm.yml`). */
export async function proposedFor(
  folder: string,
): Promise<{ commands: PageCommands; packages: boolean }> {
  const entries = await fs.readdir(folder);
  return {
    commands: proposedCommands(await commandFacts(folder, entries)),
    packages: entries.includes('apm.yml'),
  };
}

/** The `.shellie.yml` text for what was found (pure). */
export function proposeConfig(
  facts: Omit<RepoFacts, 'existing'> & { existing?: string | null },
  baseBranch: string,
): string {
  // Quoted, so a branch named `null` or `1.0` and a file name with `#` or `: ` stay strings.
  const lines = [
    `base: ${JSON.stringify(baseBranch)}`,
    `branch: "${DEFAULT_BRANCH_TEMPLATE}"`,
  ];
  if (facts.envFiles.length > 0)
    lines.push(
      `copy: [${facts.envFiles.map((f) => JSON.stringify(f)).join(', ')}]`,
    );
  const { setup, run } = proposedCommands(facts);
  if (setup) lines.push('setup:', ...setup.map((c) => `  - ${c}`));
  if (run)
    lines.push(
      'run:',
      ...Object.entries(run).map(([name, c]) => `  ${name}: ${c}`),
    );
  if (facts.apm)
    lines.push(
      '# apm.yml found: agent packages are installed by Shellie (set apm: false to skip)',
    );
  return `${lines.join('\n')}\n`;
}

/** The git-ignored `.env*` and `appsettings.*.local.json` files in a repo's top folder, sorted. */
export async function findEnvCandidates(
  top: string,
  git: Pick<GitClient, 'run'>,
  entries?: string[],
): Promise<string[]> {
  const names = entries ?? (await fs.readdir(top));
  const candidates = names
    .filter(
      (e) => e.startsWith('.env') || /^appsettings\..+\.local\.json$/i.test(e),
    )
    .sort();
  if (candidates.length === 0) return [];
  try {
    const ignored = new Set(
      (await git.run(top, ['check-ignore', '--', ...candidates]))
        .split(/\r?\n/)
        .filter(Boolean),
    );
    return candidates.filter((c) => ignored.has(c));
  } catch {
    // check-ignore exits 1 when nothing is ignored
    return [];
  }
}

async function commandFacts(
  top: string,
  entries: string[],
): Promise<CommandFacts> {
  const lockfile = entries.includes('package-lock.json')
    ? 'npm'
    : entries.includes('pnpm-lock.yaml')
      ? 'pnpm'
      : entries.includes('yarn.lock')
        ? 'yarn'
        : null;
  let devScript: RepoFacts['devScript'] = null;
  const pkg = await readJson<{ scripts?: Record<string, unknown> }>(
    path.join(top, 'package.json'),
  );
  if (typeof pkg?.scripts?.dev === 'string') devScript = 'dev';
  else if (typeof pkg?.scripts?.start === 'string') devScript = 'start';
  return {
    lockfile,
    dotnet: entries.filter((e) => /\.(slnx?|csproj)$/i.test(e)).sort(),
    devScript,
  };
}

async function readFacts(
  git: GitClient,
  top: string,
): Promise<{ facts: RepoFacts; existingFile: string | null }> {
  const entries = await fs.readdir(top);
  const envFiles = await findEnvCandidates(top, git, entries);
  const existingFile = await configFileFor(top);
  return {
    existingFile,
    facts: {
      ...(await commandFacts(top, entries)),
      apm: entries.includes('apm.yml'),
      envFiles,
      existing: existingFile ? await fs.readFile(existingFile, 'utf8') : null,
    },
  };
}

export async function inspectRepo(
  folder: string,
  deps: { git: GitClient; connections: Connection[]; worksOn?: WorksOn },
): Promise<RepoInspection> {
  const { git } = deps;
  let top: string | null = null;
  try {
    top = await git.toplevel(await fs.realpath(folder));
  } catch {
    // missing folder
  }
  // No folder in the message: every IPC rejection is reported to telemetry, and the page shows the folder.
  if (!top) throw new Error('Not a git repository');

  const url = await git.remoteUrl(top, 'origin');
  let remote: RepoInspection['remote'] = null;
  if (url) {
    const azure = parseAzureReposRemote(url);
    const connection = azure ? matchConnection(url, deps.connections) : null;
    const gh = azure ? null : parseGithubRemote(url);
    const owners = gh
      ? deps.connections.filter(
          (c) =>
            c.provider === 'github' &&
            c.github?.owner.toLowerCase() === gh.owner.toLowerCase(),
        )
      : [];
    // The project that works on this repository, else the owner's only one, else the person chooses.
    const working = workingOn(url, owners, deps.worksOn ?? new Map());
    const own =
      working.length === 1
        ? working[0]
        : owners.length === 1
          ? owners[0]
          : null;
    remote = {
      url,
      provider: azure ? 'azure-devops' : gh ? 'github' : 'other',
      connectionId: gh ? (own?.id ?? null) : (connection?.id ?? null),
      project: connection?.project ?? null,
      ...(gh
        ? {
            candidates:
              !own && owners.length > 1 ? owners.map((c) => c.id) : [],
          }
        : {}),
    };
  }

  const ref = await git.defaultBaseRef(top);
  const baseBranch =
    ref === 'HEAD'
      ? ((await git.currentBranch(top)) ?? 'main')
      : ref.replace(/^origin\//, '');

  const { facts } = await readFacts(git, top);
  return {
    folder: top,
    remote,
    baseBranch,
    facts,
    proposal: facts.existing === null ? proposeConfig(facts, baseBranch) : null,
  };
}
