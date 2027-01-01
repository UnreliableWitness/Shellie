import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { runWithInput } from '../agents/run';

type Run = typeof runWithInput;
type Env = Record<string, string | undefined>;

/** Loads the plugin that `env` names, as OpenCode does. Gives the configuration it leaves and what it says to a call. */
export async function loadWriteGuard(env: Env, directory: string) {
  const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? '{}') as {
    plugin?: string[];
    permission: Record<string, unknown>;
    agent?: Record<string, { permission?: Record<string, unknown> }>;
  };
  const file = config.plugin?.at(-1);
  if (!file || path.basename(file) !== 'guard.js')
    throw new Error('the run has no guard');
  const all = (await import(
    /* @vite-ignore */ `${pathToFileURL(file).href}?mjs`
  )) as Record<
    string,
    (o: { directory: string }) => Promise<{
      config: (c: unknown) => Promise<void>;
      'tool.execute.before': (i: unknown, o: unknown) => Promise<void>;
      'tool.execute.after': (i: unknown, o: unknown) => Promise<void>;
    }>
  >;
  const hooks = await Object.values(all)[0]({ directory });
  await hooks.config(config);
  const tries = (tool: string, args: unknown) =>
    hooks['tool.execute.before']({ tool, callID: 'c1' }, { args }).then(
      () => 'allowed',
      (e: Error) => e.message,
    );
  /** What is left of the answer of a search. */
  const found = async (tool: string, output: string) => {
    const out = { title: '', output, metadata: { matches: 9, count: 9 } };
    await hooks['tool.execute.after']({ tool, callID: 'c1' }, out);
    return out;
  };
  return { exported: Object.keys(all), config, tries, found };
}

/** `run`, with an OpenCode that says `settings` when it is asked for the person's. */
export const withSettings = (run: Run, settings: object = {}): Run =>
  (async (cmd, o) =>
    /debug\W+config/.test(cmd.args.join(' '))
      ? JSON.stringify({ agent: {}, ...settings }, null, 2)
      : run(cmd, o)) as Run;

/** A stand-in for the run of an OpenCode that loads its guard: `fake` is given the rules as they are then. */
export const loadsGuard = (fake: (...a: Parameters<Run>) => unknown): Run =>
  withSettings((async (cmd, o) => {
    const env: Env = { ...o.env, ...cmd.env };
    if (!env.OPENCODE_CONFIG_CONTENT?.includes('guard.js')) return fake(cmd, o);
    const { config } = await loadWriteGuard(env, o.cwd);
    const now = { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) };
    return fake({ ...cmd, env: { ...cmd.env, ...now } }, o);
  }) as Run);
