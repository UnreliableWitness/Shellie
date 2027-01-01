import type { Platform } from '../platform/Platform';
import { pluginRefusal } from '../bots/implement/opencodePlugins';
import { personRules, type PersonRules } from './opencodePerson';
import { unattendedEnv } from './opencodeUnattended';
import { guardedRun } from './opencodeWriteGuard';
import type { runWithInput } from './run';

/** The folder has an OpenCode plugin of its own: the run was not started. The message says what to do. */
export class PluginRefusal extends Error {}

/**
 * What every OpenCode run without a person does before it starts: the folder's plugins are looked for, the environment
 * is made, OpenCode is asked for the person's rules. The caller builds its own config from `person`. Throws
 * `PluginRefusal`, and what `personRules` throws (`SettingsRefusal`, a missing program, a stop); `run` throws
 * `UnguardedRun` when the guard was not there.
 */
export async function prepareOpencodeRun(
  d: { platform: Pick<Platform, 'opencodeCommand'>; run: typeof runWithInput },
  o: {
    /** The folder it runs in. */
    cwd: string;
    baseEnv?: Record<string, string>;
    signal?: AbortSignal;
    /** What the person can do beside removing a plugin. */
    pluginHint?: string;
    /** What it writes is looked after, and that it reads nothing of git's own. */
    guarded: boolean;
    /** The folder is Shellie's own, made fresh: nothing can be in it. */
    skipPlugins?: boolean;
  },
): Promise<{
  env: Record<string, string>;
  person: PersonRules;
  run: typeof runWithInput;
}> {
  if (!o.skipPlugins) {
    const refusal = await pluginRefusal(o.cwd, o.pluginHint);
    if (refusal) throw new PluginRefusal(refusal);
  }
  const env = unattendedEnv(o.cwd, o.baseEnv);
  const person = await personRules(d, { cwd: o.cwd, env, signal: o.signal });
  return { env, person, run: o.guarded ? guardedRun(d.run) : d.run };
}
