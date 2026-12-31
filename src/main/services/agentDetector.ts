import os from 'node:os';
import {
  AGENT_IDS,
  type AgentId,
  type AgentProbe,
  type AgentsDetected,
} from '../../shared/agents';
import { isOpencodeModel } from '../../shared/brain';
import { unattendedEnv } from '../agents/opencodeUnattended';
import type { Command, Platform } from '../platform/Platform';
import { errorFrom, execProgram } from '../platform/program';

export type ProbeRunner = (
  cmd: Command,
  timeoutMs: number,
  opts?: { signal?: AbortSignal; maxBuffer?: number },
) => Promise<{ code: number; stdout: string; stderr?: string }>;

const PROBE_TIMEOUT_MS = 5000;

/**
 * Runs a command to completion. A non-zero exit resolves with its code, and a timeout resolves with code -1 and
 * the output printed before the kill (the path line of a probe whose `--version` hangs); only a spawn failure,
 * an aborted `signal` or more output than `maxBuffer` rejects. `stderr` is returned too, for callers that read it. `maxBuffer` raises Node's
 * 1 MB limit on the output.
 */
export const runProbe: ProbeRunner = async (cmd, timeoutMs, opts) => {
  const { error, stdout, stderr } = await execProgram(
    {
      command: cmd.command,
      args: cmd.args,
      env: { ...process.env, ...cmd.env },
      timeoutMs,
      ...(opts?.maxBuffer ? { maxBuffer: opts.maxBuffer } : {}),
    },
    opts?.signal,
  );
  if (!error) return { code: 0, stdout, stderr };
  // More output than `maxBuffer`: the child is killed too, but it is no timeout.
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
    throw errorFrom(error);
  if (error.killed) return { code: -1, stdout, stderr };
  if (typeof error.code !== 'number') throw errorFrom(error);
  return { code: error.code, stdout, stderr };
};

const NOT_FOUND: AgentProbe = { found: false, version: null, path: null };
const TIMED_OUT: AgentProbe = { ...NOT_FOUND, timedOut: true };

/** A POSIX path, a drive path (C:\ or C:/) or a UNC path. */
const ABSOLUTE_PATH = /^(\/|[A-Za-z]:[\\/]|\\\\)/;

/**
 * An agent counts as found when the probe printed its path (the first absolute-path line, so a login banner
 * before it is skipped), whatever the exit code: a `--version` that hangs, fails or prints something
 * unparseable gives `version: null`, never "not found".
 */
export async function probeAgent(
  platform: Pick<Platform, 'probeCommand'>,
  run: ProbeRunner,
  id: AgentId,
): Promise<AgentProbe> {
  try {
    const { code, stdout } = await run(
      platform.probeCommand(id),
      PROBE_TIMEOUT_MS,
    );
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const at = lines.findIndex((l) => ABSOLUTE_PATH.test(l));
    if (at < 0) return code === -1 ? TIMED_OUT : NOT_FOUND;
    let version: string | null = null;
    for (const line of lines.slice(at + 1)) {
      // Copilot ends its version line with a full stop ("… 1.0.57."): that is the sentence's, not the version's.
      version =
        line.match(/\d+\.\d+\.\d+\S*/)?.[0].replace(/[.,;:]+$/, '') ?? null;
      if (version) break;
    }
    return { found: true, version, path: lines[at] };
  } catch {
    return TIMED_OUT;
  }
}

export async function detectAgents(
  platform: Platform,
  run: ProbeRunner,
): Promise<AgentsDetected> {
  const results = await Promise.all(
    AGENT_IDS.map((id) => probeAgent(platform, run, id)),
  );
  return {
    checkedAt: new Date().toISOString(),
    agents: Object.fromEntries(
      AGENT_IDS.map((id, i) => [id, results[i]]),
    ) as AgentsDetected['agents'],
    shell: { label: platform.shellLabel },
  };
}

/** `opencode models`, as a run without a person knows them: its `provider/model` lines; null when it failed, listed none or is not there. Never cached. */
export async function opencodeModels(
  platform: Pick<Platform, 'opencodeCommand'>,
  probe: ProbeRunner,
): Promise<string[] | null> {
  try {
    const cmd = platform.opencodeCommand(undefined, ['models']);
    const { code, stdout } = await probe(
      { ...cmd, env: { ...cmd.env, ...unattendedEnv(os.homedir()) } },
      15_000,
    );
    if (code !== 0) return null;
    const models = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(isOpencodeModel);
    return models.length > 0 ? models : null;
  } catch {
    return null;
  }
}
