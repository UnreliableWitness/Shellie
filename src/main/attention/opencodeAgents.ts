/**
 * The names of the developer's own OpenCode agents, read from the config files and agent folders OpenCode 1.19.3 loads
 * for a tab. Shellie's denies are written for each of them (`opencodeConfigContent`): an agent's own rules come after
 * the general ones. Names only; what cannot be read has none. Read when a tab starts, without starting OpenCode.
 */
import { readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isRecord } from '../../shared/guards';
import { parseJsonc } from '../jsonc';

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

export function opencodeAgentNames(
  folders: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string[] {
  const names = new Set<string>();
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
        for (const name of Object.keys(config[key])) names.add(name);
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
      for (const f of found)
        if (f.endsWith('.md'))
          names.add(f.slice(0, -3).split(path.sep).join('/'));
    }
  return [...names].sort();
}
