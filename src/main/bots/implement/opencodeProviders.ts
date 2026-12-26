import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openCodeDbPath } from '../../budget/openCode';
import { parseJsonc } from '../../jsonc';
import { obj } from '../report';

const KEPT = ['provider', 'disabled_providers', 'enabled_providers'];
/** Shorter than this a value is as likely an ordinary word. */
const KEY_MIN = 8;

const reads = (file: string): Promise<string | null> =>
  fs.readFile(file, 'utf8').then(
    (t) => t,
    () => null,
  );

function merged(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): Record<string, unknown> {
  const all = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const [x, y] = [obj(all[k]), obj(v)];
    all[k] = x && y ? merged(x, y) : v;
  }
  return all;
}

/** What OpenCode calls the tools of a server: all begin with this. */
const toolsOf = (server: string): string =>
  `${server.replace(/[^\w-]/g, '_')}_`;

/** The rules for the tools of these servers: allowed, but for what the person's own settings turn off or ask about. */
function serverRules(
  servers: string[],
  config: Record<string, unknown>,
): Record<string, 'allow' | 'deny'> {
  const prefixes = servers.map(toolsOf);
  const theirs = Object.entries({
    ...obj(config.tools),
    ...obj(config.permission),
  }).filter(
    ([name, v]) =>
      // Nobody is there to answer.
      (v === false || v === 'deny' || v === 'ask') &&
      prefixes.some((p) => name.startsWith(p)),
  );
  return {
    ...Object.fromEntries(prefixes.map((p) => [`${p}*`, 'allow' as const])),
    ...Object.fromEntries(theirs.map(([name]) => [name, 'deny' as const])),
  };
}

const strings = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : v !== null && typeof v === 'object'
      ? Object.values(v).flatMap(strings)
      : [];

/**
 * What the person set up for their providers in OpenCode's own configuration, for a run that loads nothing else of it.
 * A key stays where it is when it is named (`{env:…}`, `{file:…}`). `keys` are the values themselves, only to take them
 * out of what is logged or shown. `mcp` is apart: the servers of the person and of the repository in `project`, for the
 * builder only.
 */
export async function providerSettings(
  env: NodeJS.ProcessEnv,
  home: string = env.HOME || os.homedir(),
  project: string | null = null,
): Promise<{
  settings: Record<string, unknown>;
  mcp: {
    servers: Record<string, unknown>;
    rules: Record<string, 'allow' | 'deny'>;
  };
  keys: string[];
  /** Every file a key can be in: those it read, and those it looked for. */
  files: string[];
  home: string;
}> {
  const dirs = [
    path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode'),
    path.join(home, '.opencode'),
    ...(env.OPENCODE_CONFIG_DIR ? [env.OPENCODE_CONFIG_DIR] : []),
  ];
  const files = [
    ...dirs.flatMap((d) =>
      ['config.json', 'opencode.json', 'opencode.jsonc'].map((n) =>
        path.join(d, n),
      ),
    ),
    ...(env.OPENCODE_CONFIG ? [env.OPENCODE_CONFIG] : []),
  ];
  // Not among the files that hold a key: the agent works on these.
  const ofProject = project
    ? [project, path.join(project, '.opencode')].flatMap((d) =>
        ['opencode.json', 'opencode.jsonc'].map((n) => path.join(d, n)),
      )
    : [];
  let settings: Record<string, unknown> = {};
  let tools: Record<string, unknown> = {};
  const keys: string[] = [];
  for (const file of [...files, ...ofProject]) {
    const text = await reads(file);
    if (text === null) continue;
    let config: Record<string, unknown> | null;
    try {
      config = obj(parseJsonc(text));
    } catch {
      // Without the parser's own words: they can hold a part of the file.
      throw new Error(`OpenCode's settings could not be read: ${file}`);
    }
    const pick = (kept: string[]) =>
      Object.fromEntries(
        Object.entries(config ?? {}).filter(([k]) => kept.includes(k)),
      );
    // The names are looked up from another folder, and with another home, than they were written for.
    const whole = (name: string) =>
      name.startsWith('~/')
        ? path.join(home, name.slice(2))
        : path.resolve(path.dirname(file), name);
    const absolute = (v: unknown): unknown =>
      typeof v === 'string'
        ? v.replace(
            /\{file:([^}]+)\}/g,
            (_, name: string) => `{file:${whole(name.trim())}}`,
          )
        : Array.isArray(v)
          ? v.map(absolute)
          : v !== null && typeof v === 'object'
            ? Object.fromEntries(
                Object.entries(v).map(([k, x]) => [k, absolute(x)]),
              )
            : v;
    const own = (kept: string[]) =>
      absolute(pick(kept)) as Record<string, unknown>;
    if (!ofProject.includes(file)) settings = merged(settings, own(KEPT));
    tools = merged(tools, own(['mcp', 'tools', 'permission']));
  }
  const servers = obj(tools.mcp) ?? {};

  const secret = async (v: unknown) => {
    for (const s of strings(v)) {
      keys.push(s);
      for (const [, kind, at] of s.matchAll(/\{(env|file):([^}]+)\}/g)) {
        if (kind === 'file') files.push(at);
        keys.push((kind === 'env' ? env[at] : (await reads(at))?.trim()) ?? '');
      }
    }
  };
  const inOptions = async (options: unknown): Promise<void> => {
    for (const [name, v] of Object.entries(obj(options) ?? {}))
      if (/key|token|secret|password|authorization|headers/i.test(name))
        await secret(v);
      else await inOptions(v);
  };
  for (const p of Object.values(obj(settings.provider) ?? {}))
    for (const x of [p, ...Object.values(obj(obj(p)?.models) ?? {})]) {
      const { options, headers, variants } = obj(x) ?? {};
      await secret(headers);
      await inOptions(options);
      await inOptions(variants);
    }
  for (const s of Object.values(servers)) {
    const { headers, environment, oauth, url } = obj(s) ?? {};
    await secret(headers);
    await inOptions(environment);
    await inOptions(oauth);
    if (typeof url === 'string' && URL.canParse(url))
      keys.push(...new URL(url).searchParams.values());
  }
  const data = path.dirname(openCodeDbPath(env, home));
  const signIns = path.join(data, 'auth.json');
  const serverSignIns = path.join(data, 'mcp-auth.json');
  files.push(signIns, serverSignIns);
  try {
    await inOptions(JSON.parse((await reads(serverSignIns)) ?? '{}'));
  } catch {
    // As below.
  }
  const auth = await reads(signIns);
  try {
    for (const entry of Object.values(obj(JSON.parse(auth ?? '{}')) ?? {}))
      for (const k of ['key', 'token', 'access', 'refresh'])
        keys.push(...strings(obj(entry)?.[k]));
  } catch {
    // OpenCode could not sign in with it either.
  }
  return {
    settings,
    mcp: { servers, rules: serverRules(Object.keys(servers), tools) },
    keys: [...new Set(keys)]
      .filter((k) => k.length >= KEY_MIN && !/^\{(env|file):[^}]+\}$/.test(k))
      .sort((a, b) => b.length - a.length),
    files: [...new Set(files)],
    home,
  };
}
