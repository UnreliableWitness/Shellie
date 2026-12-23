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

const strings = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : v !== null && typeof v === 'object'
      ? Object.values(v).flatMap(strings)
      : [];

/**
 * What the person set up for their providers in OpenCode's own configuration, for a run that loads nothing else of it.
 * A key stays where it is when it is named (`{env:…}`, `{file:…}`). `keys` are the values themselves, only to take them
 * out of what is logged or shown.
 */
export async function providerSettings(
  env: NodeJS.ProcessEnv,
  home: string = env.HOME || os.homedir(),
): Promise<{
  settings: Record<string, unknown>;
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
  let settings: Record<string, unknown> = {};
  const keys: string[] = [];
  for (const file of files) {
    const text = await reads(file);
    if (text === null) continue;
    let config: Record<string, unknown> | null;
    try {
      config = obj(parseJsonc(text));
    } catch {
      // Without the parser's own words: they can hold a part of the file.
      throw new Error(`OpenCode's settings could not be read: ${file}`);
    }
    const own = Object.fromEntries(
      Object.entries(config ?? {}).filter(([k]) => KEPT.includes(k)),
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
    settings = merged(settings, absolute(own) as Record<string, unknown>);
  }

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
  const signIns = path.join(
    path.dirname(openCodeDbPath(env, home)),
    'auth.json',
  );
  files.push(signIns);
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
    keys: [...new Set(keys)]
      .filter((k) => k.length >= KEY_MIN && !/^\{(env|file):[^}]+\}$/.test(k))
      .sort((a, b) => b.length - a.length),
    files: [...new Set(files)],
    home,
  };
}
