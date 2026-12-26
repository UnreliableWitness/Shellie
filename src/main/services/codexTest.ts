import fs from 'node:fs';
import type { Platform } from '../platform/Platform';
import { ExitError, type runWithInput } from './prSummary';

export const CODEX_TEST_PROMPT = 'Reply with the single word: ok';
const TIMEOUT_MS = 2 * 60_000;

/** What `codex exec --json` printed says: null when the model answered, else why not (null in it: it does not say). */
export function codexAnswer(stdout: string): { problem: string | null } | null {
  let answered = false;
  let problem: string | null = null;
  for (const line of stdout.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    let e: {
      type?: unknown;
      message?: unknown;
      error?: { message?: unknown };
      item?: { type?: unknown };
    };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    // An `item` of type error is only a warning: the turn goes on after it.
    if (e.type === 'item.completed' && e.item?.type === 'agent_message')
      answered = true;
    if (e.type === 'error' || e.type === 'turn.failed') {
      const said = e.type === 'error' ? e.message : e.error?.message;
      if (typeof said === 'string' && said.trim()) problem = said.trim();
      if (e.type === 'turn.failed') return { problem };
    }
  }
  return answered ? null : { problem };
}

/**
 * One short question to a model of Codex in an empty folder, which it can only read. It keeps no session file, so
 * nothing of it is counted as a task. Null when it answered, else why not in plain words.
 */
export async function testCodexModel(
  d: { platform: Pick<Platform, 'codexCommand'>; run: typeof runWithInput },
  model: string,
  folder: string,
): Promise<{ message: string } | null> {
  const silent = { message: `${model} did not answer` };
  const said = (a: ReturnType<typeof codexAnswer>) =>
    a && (a.problem ? { message: a.problem.slice(0, 300) } : silent);
  try {
    await fs.promises.mkdir(folder, { recursive: true });
    const cmd = d.platform.codexCommand(undefined, [
      'exec',
      '--json',
      '--ephemeral',
      '--skip-git-repo-check',
      '-s',
      'read-only',
      '-m',
      model,
      // The prompt comes on stdin: spaces do not survive every Windows shell.
      '-',
    ]);
    return said(
      codexAnswer(
        await d.run(cmd, {
          cwd: folder,
          input: CODEX_TEST_PROMPT,
          timeoutMs: TIMEOUT_MS,
        }),
      ),
    );
  } catch (e) {
    if (e instanceof ExitError)
      return e.exitCode === 127
        ? { message: 'Codex was not found' }
        : (said(codexAnswer(e.stdout)) ?? silent);
    return {
      message:
        e instanceof Error && e.message.startsWith('timed out')
          ? 'The test timed out'
          : 'Codex could not be started',
    };
  }
}
