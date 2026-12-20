import { compareVersions, KNOWN_TOOLS } from '../../shared/projectNeeds';
import type { AppleStub, Command } from '../platform/Platform';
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
  now: () => number;
};

export type ToolVersion =
  /**
   * `version`: the newest; `versions`: every one installed side by side, for a tool that has several (the .NET SDKs),
   * in the order it listed them.
   */
  | { state: 'ok'; version: string; versions?: string[] }
  | { state: 'missing' }
  | { state: 'unreadable' };

/** Each run's limit: the setup check's. */
export const TOOL_TIMEOUT_MS = PROBE_TIMEOUT_MS;
/** How long a tool's version is kept before it is read again. */
export const TOOL_KEEP_MS = 10 * 60_000;
/** How long a tool that could not be read is left alone by plain reads (a fresh read asks at once). */
export const UNREADABLE_KEEP_MS = 2 * 60_000;

/** The version found (or every version, for a tool that lists several), or null. */
type Read = (out: {
  stdout: string;
  stderr: string;
}) => string | string[] | null;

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

/**
 * A command, and Apple's stand-in for its program when there is one (`Platform.appleStub`): run without what it stands
 * for, it opens an install window (python3: the command line tools) or says there is no Java. Run only when its
 * guard exits 0.
 */
type Candidate = Command & { appleStub?: AppleStub };

/** `name args…` through the platform's tool command, with Apple's stand-in for `name` when the platform has one. */
const candidate = (
  d: ToolVersionDeps,
  name: string,
  args: string[],
): Candidate => {
  const stub = d.platform.appleStub?.(name);
  return {
    ...d.platform.toolCommand(name, args),
    ...(stub && { appleStub: stub }),
  };
};

type Way = {
  /** Tried in order; the first that gives a version is the tool's. */
  commands: (d: ToolVersionDeps) => Candidate[];
  read: Read;
  timeoutMs?: number;
  /** It ran (exit 0) and listed nothing: the tool is not there (.NET with runtimes only). */
  emptyIsMissing?: boolean;
};

/** `dotnet --list-sdks`: `8.0.404 [C:\Program Files\dotnet\sdk]`, one SDK a line. */
const SDK_LINE = /^[ \t]*v?(\d+\.\d+\.\d+\S*)[ \t]+\[.*\][ \t]*\r?$/gm;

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
  // Every SDK installed side by side, which is what a repository builds with (a `global.json` picks among them): a
  // need holds when any of them does. Runtimes alone are no SDK.
  dotnet: {
    commands: (d) => [d.platform.toolCommand('dotnet', ['--list-sdks'])],
    read: ({ stdout }) => {
      const sdks = [...stdout.matchAll(SDK_LINE)].map((m) => m[1]);
      return sdks.length ? sdks : null;
    },
    emptyIsMissing: true,
  },
  // Python 2 prints its version to stderr. On Windows `python` may be the Store's stub, which prints nothing on
  // stdout and exits 9009: it never gives a version, so it never counts as installed. On a Mac /usr/bin/python3 is
  // Apple's stub, run only when the command line tools are there; a python3 elsewhere on PATH runs as usual. The
  // platform says the order (Windows: the py launcher first).
  python: {
    commands: (d) =>
      d.platform
        .pythonVersionArgs()
        .map(([name, ...args]) => candidate(d, name, args)),
    read: ({ stdout, stderr }) =>
      last(/^[ \t]*Python (\d+\.\d+(?:\.\d+)?\S*)/gm, `${stdout}\n${stderr}`),
  },
  // `java -version` writes to stderr: `openjdk version "17.0.11" 2024-04-16`. On a Mac /usr/bin/java is Apple's
  // stub, run only when `java_home` finds a JDK.
  java: {
    commands: (d) => [candidate(d, 'java', ['-version'])],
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

/** Past a run's own limit: the runner kills only the process it started, and a grandchild can keep the output open. */
export const TOOL_GRACE_MS = 1000;

/**
 * `run`, answering "out of time" (-1) at its limit plus a grace whatever the process does: on Windows PowerShell →
 * az.cmd → python can hold the pipes after PowerShell is killed, and the read must not wait for it. The process
 * tree is not killed here: the runner gives no process id (`runProbe` kills only its own child).
 */
function raced(run: ToolVersionDeps['run']): ToolVersionDeps['run'] {
  return (cmd, timeoutMs, opts) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<{ code: number; stdout: string }>((resolve) => {
      timer = setTimeout(
        () => resolve({ code: -1, stdout: '' }),
        timeoutMs + TOOL_GRACE_MS,
      );
    });
    return Promise.race([run(cmd, timeoutMs, opts), late]).finally(() =>
      clearTimeout(timer),
    );
  };
}

/**
 * Whether to run a tool that has Apple's stand-in: yes when it resolves somewhere other than the stand-in's path, or
 * it is the stand-in and its guard says what it stands for is there; no when it is not on PATH or it is the stand-in
 * alone; null when that could not be told. The lookup finds the path without running the tool.
 */
async function notTheStub(
  d: ToolVersionDeps,
  stub: AppleStub,
): Promise<boolean | null> {
  const where = await attempt(d, stub.lookup, TOOL_TIMEOUT_MS);
  if (!where) return null;
  // The last line holding a path: a login shell may print its own lines first.
  const path = last(/^[ \t]*(\/.*?)[ \t]*\r?$/gm, where.stdout);
  if (where.code !== 0 || !path) return false;
  if (path !== stub.path) return true;
  const guard = await attempt(d, stub.guard, TOOL_TIMEOUT_MS);
  return guard ? guard.code === 0 : null;
}

async function readOnce(
  given: ToolVersionDeps,
  id: string,
): Promise<ToolVersion> {
  const d = { ...given, run: raced(given.run) };
  if (id === 'git') {
    const r = await probeGit(d);
    if (r.state === 'ok' && r.detail) return { state: 'ok', version: r.detail };
    return r.state === 'missing'
      ? { state: 'missing' }
      : { state: 'unreadable' };
  }
  const way = WAYS[id];
  let unreadable = false;
  for (const { appleStub, ...cmd } of way.commands(d)) {
    if (appleStub) {
      const run = await notTheStub(d, appleStub);
      if (run === null) unreadable = true;
      if (run !== true) continue;
    }
    const r = await attempt(d, cmd, way.timeoutMs ?? TOOL_TIMEOUT_MS);
    if (!r) {
      unreadable = true;
      continue;
    }
    const found = way.read({ stdout: r.stdout, stderr: r.stderr ?? '' });
    if (typeof found === 'string') return { state: 'ok', version: found };
    if (found) {
      const newest = [...found].sort(compareVersions).at(-1)!;
      return { state: 'ok', version: newest, versions: found };
    }
    // It ran and said nothing like a version: a tool that works would have, unless listing nothing means none.
    if (r.code === 0 && !way.emptyIsMissing) unreadable = true;
  }
  return unreadable ? { state: 'unreadable' } : { state: 'missing' };
}

/** Kept per runner, so a test's fake runner has its own. */
const kept = new WeakMap<
  ToolVersionDeps['run'],
  Map<string, { at: number; keepMs: number; result: Promise<ToolVersion> }>
>();

/** Forgets what was read of a tool (the setup check found it changed: installed, updated): the next read runs it. */
export function forgetToolVersion(
  d: Pick<ToolVersionDeps, 'run'>,
  toolId: string,
): void {
  kept.get(d.run)?.delete(toolId);
}

/**
 * This computer's version of a tool from `KNOWN_TOOLS`, by its id (an alias or any other name runs nothing and
 * is unreadable). Missing when the tool is not there; unreadable when it ran out of time, could not be run, or
 * printed something Shellie does not know. A version or a missing tool is kept for ten minutes per tool (reads that
 * arrive while one runs share it); an unreadable one for two minutes, so rebuilds do not start it again and again.
 * `fresh` reads again, whatever is kept.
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
  if (k && !o.fresh && now - k.at < k.keepMs) return k.result;
  const result = readOnce(d, toolId).catch((): ToolVersion => ({
    state: 'unreadable',
  }));
  const entry = { at: now, keepMs: TOOL_KEEP_MS, result };
  tools.set(toolId, entry);
  const v = await result;
  if (v.state === 'unreadable') entry.keepMs = UNREADABLE_KEEP_MS;
  return v;
}
