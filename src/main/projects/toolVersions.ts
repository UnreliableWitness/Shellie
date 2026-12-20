import { KNOWN_TOOLS } from '../../shared/projectNeeds';
import type { Command } from '../platform/Platform';
import {
  attempt,
  AZ_TIMEOUT_MS,
  PROBE_TIMEOUT_MS,
  probeGit,
} from '../setup/probes';
import type { ProbeDeps } from '../setup/probes';

export type ToolVersionDeps = Pick<
  ProbeDeps,
  'run' | 'platform' | 'findGit'
> & {
  /** Windows asks the py launcher for Python first. */
  windows: boolean;
  now: () => number;
};

export type ToolVersion =
  | { state: 'ok'; version: string }
  | { state: 'missing' }
  | { state: 'unreadable' };

/** Each run's limit: the setup check's. */
export const TOOL_TIMEOUT_MS = PROBE_TIMEOUT_MS;
/** How long a tool's version is kept before it is read again. */
export const TOOL_KEEP_MS = 10 * 60_000;

type Read = (out: { stdout: string; stderr: string }) => string | null;

/** The last match of `re`'s first group in `text`: a login shell may print its own lines before the tool's. */
const last = (re: RegExp, text: string): string | null =>
  [...text.matchAll(re)].at(-1)?.[1] ?? null;

/** A full line holding only a version, like `dotnet --version` prints. */
const BARE = /^[ \t]*v?(\d+\.\d+\.\d+[^\s]*)[ \t]*\r?$/gm;

/** Java 8 and older say 1.8.0_381: that is 8.0.381. */
function javaVersion(raw: string): string {
  const old = /^1\.(\d+)(?:\.(\d+))?(?:_(\d+))?/.exec(raw);
  return old ? [old[1], old[2] ?? '0', old[3] ?? '0'].join('.') : raw;
}

type Way = {
  /** Tried in order; the first that gives a version is the tool's. */
  commands: (d: ToolVersionDeps) => Command[];
  read: Read;
  timeoutMs?: number;
};

/**
 * Every tool's fixed command and how its output is read. The keys are `KNOWN_TOOLS`' ids (git apart: the setup
 * check's own probe reads it, which never runs the Mac's stub), and nothing else reaches a command line: no name,
 * flag or range from a page.
 */
const WAYS: Record<string, Way> = {
  node: {
    commands: (d) => [d.platform.toolCommand('node', ['--version'])],
    read: ({ stdout }) => last(BARE, stdout),
  },
  // The SDK's version, which is what a repository builds with.
  dotnet: {
    commands: (d) => [d.platform.toolCommand('dotnet', ['--version'])],
    read: ({ stdout }) => last(BARE, stdout),
  },
  // Python 2 prints its version to stderr. On Windows `python` may be the Store's stub, which prints nothing on
  // stdout and exits 9009: it never gives a version, so it never counts as installed.
  python: {
    commands: (d) =>
      d.windows
        ? [
            d.platform.toolCommand('py', ['-3', '--version']),
            d.platform.toolCommand('python', ['--version']),
          ]
        : [
            d.platform.toolCommand('python3', ['--version']),
            d.platform.toolCommand('python', ['--version']),
          ],
    read: ({ stdout, stderr }) =>
      last(/^[ \t]*Python (\d+\.\d+(?:\.\d+)?\S*)/gm, `${stdout}\n${stderr}`),
  },
  // `java -version` writes to stderr: `openjdk version "17.0.11" 2024-04-16`.
  java: {
    commands: (d) => [d.platform.toolCommand('java', ['-version'])],
    read: ({ stdout, stderr }) => {
      const raw = last(/ version "(\d[^"]*)"/g, `${stdout}\n${stderr}`);
      return raw === null ? null : javaVersion(raw);
    },
  },
  // `go version go1.22.3 darwin/arm64`
  go: {
    commands: (d) => [d.platform.toolCommand('go', ['version'])],
    read: ({ stdout }) => last(/\bgo version go(\d+(?:\.\d+)*\S*)/g, stdout),
  },
  // `Docker version 27.0.3, build 7d4bcd8`
  docker: {
    commands: (d) => [d.platform.toolCommand('docker', ['--version'])],
    read: ({ stdout }) =>
      last(/\bDocker version (\d+(?:\.\d+)*[^\s,]*)/g, stdout),
  },
  // `az version` prints JSON: `"azure-cli": "2.61.0"`. az starts Python, so it gets the setup check's longer limit.
  az: {
    commands: (d) => [
      d.platform.toolCommand('az', ['version', '--output', 'json']),
    ],
    read: ({ stdout }) => last(/"azure-cli"\s*:\s*"(\d[^"]*)"/g, stdout),
    timeoutMs: AZ_TIMEOUT_MS,
  },
};

async function readOnce(d: ToolVersionDeps, id: string): Promise<ToolVersion> {
  if (id === 'git') {
    const r = await probeGit(d);
    if (r.state === 'ok' && r.detail) return { state: 'ok', version: r.detail };
    return r.state === 'missing'
      ? { state: 'missing' }
      : { state: 'unreadable' };
  }
  const way = WAYS[id];
  let unreadable = false;
  for (const cmd of way.commands(d)) {
    const r = await attempt(d, cmd, way.timeoutMs ?? TOOL_TIMEOUT_MS);
    if (!r) {
      unreadable = true;
      continue;
    }
    const version = way.read({ stdout: r.stdout, stderr: r.stderr ?? '' });
    if (version) return { state: 'ok', version };
    // It ran and said nothing like a version: a tool that works would have.
    if (r.code === 0) unreadable = true;
  }
  return unreadable ? { state: 'unreadable' } : { state: 'missing' };
}

/** Kept per runner, so a test's fake runner has its own. */
const kept = new WeakMap<
  ToolVersionDeps['run'],
  Map<string, { at: number; result: Promise<ToolVersion> }>
>();

/**
 * This computer's version of a tool from `KNOWN_TOOLS`, by its id (an alias or any other name runs nothing and
 * is unreadable). Missing when the tool is not there; unreadable when it ran out of time, could not be run, or
 * printed something Shellie does not know. Kept for ten minutes per tool, missing and unreadable too; `fresh`
 * reads again.
 */
export async function readToolVersion(
  d: ToolVersionDeps,
  toolId: string,
  o: { fresh?: boolean } = {},
): Promise<ToolVersion> {
  const known =
    KNOWN_TOOLS.some((t) => t.id === toolId) &&
    (toolId === 'git' || Object.hasOwn(WAYS, toolId));
  if (!known) return { state: 'unreadable' };
  let tools = kept.get(d.run);
  if (!tools) {
    tools = new Map();
    kept.set(d.run, tools);
  }
  const now = d.now();
  const k = tools.get(toolId);
  if (k && !o.fresh && now - k.at < TOOL_KEEP_MS) return k.result;
  const result = readOnce(d, toolId);
  tools.set(toolId, { at: now, result });
  return result;
}
