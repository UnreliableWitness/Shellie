/**
 * The names of the developer's own OpenCode agents, read from the config files and agent folders OpenCode 1.19.3 loads
 * for a tab. Shellie's denies are written for each of them (`opencodeConfigContent`): an agent's own rules come after
 * the general ones. Their own rules come along, per source, to tell which tools an agent is denied outright. What
 * cannot be read has none. Read when a tab starts, without starting OpenCode.
 */
import { readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isRecord } from '../../shared/guards';
import { splitFrontmatter } from '../brain/pages';
import { parseJsonc } from '../jsonc';
import { agentRules } from './opencodePlugin';

/** The folders and files OpenCode reads its config from, for a tab in one of `folders`. */
function places(
  folders: readonly string[],
  env: NodeJS.ProcessEnv,
  home: string,
): { dirs: string[]; files: string[] } {
  const dirs = [
    path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode'),
    path.join(home, '.opencode'),
    ...folders.map((f) => path.join(f, '.opencode')),
    ...(env.OPENCODE_CONFIG_DIR ? [env.OPENCODE_CONFIG_DIR] : []),
  ];
  return {
    dirs,
    files: [
      ...[...dirs, ...folders].flatMap((d) =>
        ['config.json', 'opencode.json', 'opencode.jsonc'].map((n) =>
          path.join(d, n),
        ),
      ),
      ...(env.OPENCODE_CONFIG ? [env.OPENCODE_CONFIG] : []),
    ],
  };
}

/** The developer's agents by name, each with the `permission` every source gives it. */
export function opencodeAgents(
  folders: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): Map<string, unknown[]> {
  const out = new Map<string, unknown[]>();
  const add = (name: string, config: unknown) => {
    const rules = agentRules(config);
    out.set(name, [...(out.get(name) ?? []), ...(rules ? [rules] : [])]);
  };
  const { dirs, files } = places(folders, env, home);
  for (const file of files) {
    let config: unknown;
    try {
      config = parseJsonc(readFileSync(file, 'utf8'));
    } catch {
      // Not there, or not readable: OpenCode does not start with a config it cannot parse.
      continue;
    }
    if (!isRecord(config)) continue;
    for (const key of ['agent', 'mode'])
      if (isRecord(config[key]))
        for (const [name, agent] of Object.entries(config[key]))
          add(name, agent);
  }
  // `agent/team/sub.md` is the agent `team/sub`.
  for (const dir of dirs)
    for (const kind of ['agent', 'agents', 'mode', 'modes']) {
      let found: string[];
      try {
        found = readdirSync(path.join(dir, kind), {
          recursive: true,
          encoding: 'utf8',
        });
      } catch {
        continue;
      }
      for (const f of found) {
        if (!f.endsWith('.md')) continue;
        let agent: unknown = null;
        try {
          agent = splitFrontmatter(
            readFileSync(path.join(dir, kind, f), 'utf8'),
          ).data;
        } catch {
          // Its rules are not known: it gets every deny.
        }
        add(f.slice(0, -3).split(path.sep).join('/'), agent);
      }
    }
  return out;
}

/** Whether OpenCode skips the project's config: like OpenCode's own flags, only "true" or "1" (any case) is on. */
export function projectConfigDisabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const value = env.OPENCODE_DISABLE_PROJECT_CONFIG?.toLowerCase();
  return value === 'true' || value === '1';
}
