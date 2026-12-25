import path from 'node:path';
import { BRAIN_AGENT } from '../../shared/brainAgent';
import { isRecord } from '../../shared/guards';
import {
  opencodeEditPermission,
  opencodeFolderBash,
  opencodePermission,
} from '../secrets/deny';

/**
 * The OpenCode plugin Shellie writes to `<userData>/opencode/shellie-attention.js` and loads through
 * OPENCODE_CONFIG_CONTENT. It reports when the main session waits on the developer. Plain JS, no imports: OpenCode
 * (Bun) loads it as is. OpenCode rejects modules with exports other than plugin functions, so it exports one.
 */
export const OPENCODE_PLUGIN_SOURCE = `// Written by Shellie on every start; edits are overwritten.
export const ShellieAttention = async () => {
  const url = process.env.SHELLIE_ATTENTION_URL;
  const token = process.env.SHELLIE_ATTENTION_TOKEN;
  const terminalId = process.env.SHELLIE_TERMINAL_ID;
  if (!url || !token || !terminalId) return {};
  const children = new Set();
  let last = '';
  const send = (state, kind, message) => {
    const key = state + '|' + (kind || '') + '|' + (message || '');
    if (key === last) return;
    last = key;
    const body = { terminalId, state };
    if (kind) body.kind = kind;
    if (message) body.message = String(message).slice(0, 2000);
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-shellie-token': token },
      body: JSON.stringify(body),
    }).catch(() => {});
  };
  return {
    event: async ({ event }) => {
      try {
        const p = event.properties || {};
        if (event.type === 'session.created' || event.type === 'session.updated') {
          if (p.info && p.info.parentID) children.add(p.info.id || p.sessionID);
          return;
        }
        const child = p.sessionID && children.has(p.sessionID);
        // A subagent's prompt blocks the run, but its status, idle and error events would give a false done.
        if (child && !/^(permission|question)\\./.test(event.type)) return;
        switch (event.type) {
          case 'permission.asked':
            return send('blocked', 'permission', [p.permission, (p.patterns || []).join(' ')].filter(Boolean).join(': '));
          case 'question.asked':
            return send('blocked', 'question');
          case 'permission.replied':
          case 'question.replied':
          case 'question.rejected':
            return send('working');
          case 'session.status':
            if (!p.status) return;
            return send(p.status.type === 'idle' ? 'done' : 'working');
          case 'session.idle':
            return send('done');
          case 'session.error':
            return send('done', 'error', p.error && (p.error.name || p.error.message));
        }
      } catch {}
    },
  };
};
`;

/** A permission entry as a pattern map: a plain action ("allow") becomes `{"*": "allow"}`. */
const patterns = (v: unknown): Record<string, unknown> =>
  isRecord(v) ? v : typeof v === 'string' ? { '*': v } : {};

/** An agent's own rules as OpenCode reads them: its older `tools` switches first, then `permission`; null without any. */
export function agentRules(agent: unknown): Record<string, unknown> | null {
  if (!isRecord(agent)) return null;
  const out: Record<string, unknown> = {};
  for (const [tool, on] of Object.entries(
    isRecord(agent.tools) ? agent.tools : {},
  ))
    out[/^(write|edit|patch|multiedit)$/.test(tool) ? 'edit' : tool] = on
      ? 'allow'
      : 'deny';
  Object.assign(out, patterns(agent.permission));
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Whether an agent's own rules deny it `tool` whole, so OpenCode does not show it the tool. With rules from several
 * files their order once merged is not known: then every rule about the tool must deny it.
 */
function deniedOutright(sources: unknown[], tool: string): boolean {
  const about = sources
    .map((s) =>
      Object.entries(patterns(s))
        .filter(([key]) => covers(key, tool))
        .flatMap(([, v]) => Object.entries(patterns(v))),
    )
    .filter((rules) => rules.length > 0);
  if (about.length === 1) {
    const [pattern, action] = about[0].at(-1)!;
    return pattern === '*' && action === 'deny';
  }
  const all = about.flat();
  return (
    all.some(([pattern]) => pattern === '*') &&
    all.every(([, action]) => action === 'deny')
  );
}

/** `rules` with each of `globs` denied, after everything else. */
const denyLast = (rules: unknown, globs: string[]) =>
  globs.reduce<unknown>((r, g) => last(r, g, 'deny'), rules);

/** The tools Shellie's own rules are for. */
const TOOLS = ['read', 'edit', 'bash', 'external_directory'] as const;

/**
 * The same tools under keys no config of the developer's has. OpenCode merges Shellie's config into theirs key by key,
 * in the order of their file, so a deny under `read` can land before their later `"*": "allow"` and lose. A new key
 * lands last, and OpenCode matches a key as a pattern (checked with 1.19.3).
 */
const LATE: Record<(typeof TOOLS)[number], string> = {
  read: 'r?ad',
  edit: 'ed?t',
  bash: 'ba?h',
  external_directory: 'external?directory',
};

/** The agents of OpenCode's own a tab starts with; the others follow the general rules unless a config names them. */
const TAB_AGENTS = ['build', 'plan'];

/** Whether a top-level key (it may hold `*` and `?`) is about `tool`. */
const covers = (key: string, tool: string) =>
  new RegExp(
    `^${key
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')}$`,
    's',
  ).test(tool);

/**
 * The developer's own `permission` with, for each of `TOOLS` it names, every later rule about that tool (`"*": "allow"`)
 * inside the tool's own rules. OpenCode lets the last match win over all keys, so the tool can then move to the end
 * (`toolsLast`) and still mean what the developer wrote.
 */
function settled(own: Record<string, unknown>): Record<string, unknown> {
  const out = { ...own };
  const keys = Object.keys(own);
  for (const tool of TOOLS) {
    if (!(tool in own)) continue;
    for (const key of keys.slice(keys.indexOf(tool) + 1))
      if (covers(key, tool))
        for (const [glob, action] of Object.entries(patterns(own[key])))
          out[tool] = last(out[tool], glob, action as string);
  }
  return out;
}

/** `permission` with Shellie's tools last, so none of the developer's keys comes after a deny. */
function toolsLast(permission: Record<string, unknown>) {
  const out = { ...permission };
  for (const tool of TOOLS)
    if (tool in out) {
      const rules = out[tool];
      delete out[tool];
      out[tool] = rules;
    }
  return out;
}

/** `permission` with the deny entries for the secret files added to `read` and `bash`. */
function withDeny(own: Record<string, unknown>, paths: string[]) {
  const deny = opencodePermission(paths);
  return {
    ...own,
    read: denyLast(own.read, Object.keys(deny.read)),
    bash: denyLast(own.bash, Object.keys(deny.bash)),
  };
}

/** `rules` with `pattern` set to `action` as its last entry (OpenCode's last matching rule wins). */
const last = (rules: unknown, pattern: string, action: string) => {
  const { [pattern]: _, ...rest } = patterns(rules);
  return { ...rest, [pattern]: action };
};

/** A Windows absolute path (`C:\…`, `\\server\…`) is read with win32 rules on any platform, so tests can use one. */
export const pathFor = (p: string) =>
  /^([A-Za-z]:[\\/]|\\\\)/.test(p) ? path.win32 : path.posix;

/** OpenCode globs take forward slashes: a backslash is an escape to it, not a separator. */
export const slashes = (p: string) => p.replace(/\\/g, '/');

/**
 * `permission` with the brain folder readable from outside the project and not editable, after the developer's own
 * rules. OpenCode matches `edit` rules against the path from the tab's folder (an absolute pattern never matched,
 * checked live with 1.19.3), so the deny names the brain from each of `worktrees`, and by its absolute path as well
 * (a brain on another drive, a later OpenCode). Every glob uses forward slashes. A worktree inside the brain gets no
 * edit deny at all: any glob for the brain would cover the worktree's own files.
 */
function withBrain(
  permission: Record<string, unknown>,
  brainDir: string,
  worktrees: readonly string[],
) {
  const p = pathFor(brainDir);
  const glob = `${slashes(brainDir).replace(/\/+$/, '')}/**`;
  const inBrain = worktrees.some((w) => {
    const r = p.relative(brainDir, w);
    return r === '' || (!r.startsWith('..') && !p.isAbsolute(r));
  });
  const editGlobs = inBrain
    ? []
    : [
        ...new Set([
          ...worktrees.map((w) => `${slashes(p.relative(w, brainDir))}/**`),
          glob,
        ]),
      ];
  return {
    ...permission,
    external_directory: last(permission.external_directory, glob, 'allow'),
    ...(editGlobs.length
      ? {
          edit: denyLast(permission.edit, editGlobs),
        }
      : {}),
  };
}

/**
 * A task-folder task's folders: those its agents may read, those they may not edit, and those they may not read
 * (Shellie's local files, wherever an allowed folder holds them).
 */
export type OpencodeFolders = {
  read: string[];
  denyEdit: string[];
  denyRead?: string[];
};

/**
 * `permission` with a task folder's folders readable from outside the project, and edit denied in `denyEdit` as the
 * brain's is (from each of `worktrees`, and absolute). A worktree inside a denied folder gets no deny for it.
 */
function withFolders(
  permission: Record<string, unknown>,
  folders: OpencodeFolders,
  worktrees: readonly string[],
) {
  const glob = (d: string) => `${slashes(d).replace(/\/+$/, '')}/**`;
  const denied = folders.denyEdit.filter((d) => {
    const p = pathFor(d);
    return !worktrees.some((w) => {
      const r = p.relative(d, w);
      return r === '' || (!r.startsWith('..') && !p.isAbsolute(r));
    });
  });
  const editGlobs = [
    ...new Set([
      ...denied.flatMap((d) =>
        worktrees.map((w) => `${slashes(pathFor(d).relative(w, d))}/**`),
      ),
      ...Object.keys(opencodeEditPermission(denied)),
    ]),
  ];
  const secret = folders.denyRead ?? [];
  // From the tab's folder, as OpenCode matches `edit`, and absolute, as it matches a file outside the project.
  const readGlobs = [
    ...new Set([
      ...secret.flatMap((d) =>
        worktrees.map((w) => `${slashes(pathFor(d).relative(w, d))}/**`),
      ),
      ...secret.map(glob),
    ]),
  ];
  return {
    ...permission,
    external_directory: denyLast(
      folders.read.reduce<unknown>(
        (rules, d) => last(rules, glob(d), 'allow'),
        permission.external_directory,
      ),
      secret.map(glob),
    ),
    ...(secret.length
      ? {
          read: denyLast(permission.read, readGlobs),
          bash: denyLast(permission.bash, secret.flatMap(opencodeFolderBash)),
        }
      : {}),
    ...(editGlobs.length
      ? {
          edit: denyLast(permission.edit, editGlobs),
        }
      : {}),
  };
}

/** The brain agent of a task in OpenCode's config: what it is for, what it is told, and its model (null: the tab's). */
export type OpencodeBrainAgent = {
  description: string;
  prompt: string;
  model: string | null;
};

/**
 * OPENCODE_CONFIG_CONTENT with Shellie's plugin added, and `instructions` (a file with the `shellie run` line)
 * when given, and `permission` deny entries for `denyPaths` (untracked secret files), and read-only access to
 * `brainDir` (the task's brain folder, from the tab's folder `worktrees`, as given and real), and the brain agent (`brainAgent`, a subagent that only reads) with it; undefined when the
 * developer's own value is not a JSON object.
 */
export function opencodeConfigContent(
  existing: string | undefined,
  pluginPath: string | null,
  instructions?: string,
  denyPaths: string[] = [],
  brainDir?: string,
  worktrees: readonly string[] = [],
  brainAgent?: OpencodeBrainAgent,
  folders?: OpencodeFolders,
  /** The developer's own agents with their rules (`opencodeAgents`): each gets the denies after its own rules. */
  agents: ReadonlyMap<string, unknown[]> = new Map(),
): string | undefined {
  // The developer's own `permission`; a plain action ("allow") applies to every tool.
  const permission = (given: unknown) => {
    const own = settled(
      isRecord(given) ? given : typeof given === 'string' ? { '*': given } : {},
    );
    const denied = denyPaths.length > 0 ? withDeny(own, denyPaths) : own;
    const withB = brainDir ? withBrain(denied, brainDir, worktrees) : denied;
    return toolsLast(folders ? withFolders(withB, folders, worktrees) : withB);
  };
  // Shellie's own denies alone, under the keys that land last: only ever stricter than what the developer wrote.
  const denies: Record<string, Record<string, 'deny'>> = {};
  for (const [tool, rules] of Object.entries(permission({}))) {
    const deny = Object.entries(patterns(rules)).filter(
      ([, a]) => a === 'deny',
    );
    if (deny.length > 0)
      denies[LATE[tool as (typeof TOOLS)[number]]] = Object.fromEntries(
        deny,
      ) as Record<string, 'deny'>;
  }
  /** Each agent a tab can use, with the denies after its own rules. */
  const withDenies = (own: unknown, brain: Record<string, unknown>) => {
    const given: Record<string, unknown> = {
      ...(isRecord(own) ? own : {}),
      ...brain,
    };
    if (Object.keys(denies).length === 0) return given;
    for (const name of new Set([
      ...TAB_AGENTS,
      ...agents.keys(),
      ...Object.keys(given),
    ])) {
      const agent = given[name];
      if (agent !== undefined && !isRecord(agent)) continue;
      const own = agentRules(agent);
      const sources = [...(agents.get(name) ?? []), ...(own ? [own] : [])];
      // A tool it is denied outright gets no deny after that: OpenCode would show it the tool again.
      const late = Object.fromEntries(
        TOOLS.filter((t) => !deniedOutright(sources, t)).flatMap((t) =>
          denies[LATE[t]] ? [[LATE[t], denies[LATE[t]]]] : [],
        ),
      );
      if (Object.keys(late).length === 0) continue;
      const rules = agent?.permission;
      given[name] = {
        ...agent,
        permission: {
          ...(typeof rules === 'string' ? patterns(rules) : (rules ?? {})),
          ...late,
        },
      };
    }
    return given;
  };
  const agentsOf = (own: unknown) => {
    // Only with the brain's folder readable; a `brain` agent of the developer's own is left as it is.
    const brain =
      brainDir && brainAgent && !(isRecord(own) && BRAIN_AGENT in own)
        ? {
            [BRAIN_AGENT]: {
              description: brainAgent.description,
              mode: 'subagent',
              prompt: brainAgent.prompt,
              ...(brainAgent.model ? { model: brainAgent.model } : {}),
              // It only reads, whatever a page tells it.
              permission: { edit: 'deny', bash: 'deny', webfetch: 'deny' },
            },
          }
        : {};
    const all = withDenies(own, brain);
    return Object.keys(all).length > 0 ? { agent: all } : {};
  };
  const extra = (config: {
    instructions?: unknown;
    permission?: unknown;
    agent?: unknown;
  }) => ({
    ...agentsOf(config.agent),
    ...(instructions
      ? {
          instructions: [
            ...(Array.isArray(config.instructions) ? config.instructions : []),
            instructions,
          ],
        }
      : {}),
    ...(denyPaths.length > 0 || brainDir || folders
      ? { permission: { ...permission(config.permission), ...denies } }
      : {}),
  });
  // No plugin and nothing else to add: the developer's own value (if any) is left alone.
  const nothing =
    !pluginPath &&
    !instructions &&
    denyPaths.length === 0 &&
    !brainDir &&
    !folders;
  if (nothing) return undefined;
  const plugin = (list: unknown[]) =>
    pluginPath ? { plugin: [...list, pluginPath] } : {};
  if (!existing) return JSON.stringify({ ...plugin([]), ...extra({}) });
  let parsed: unknown;
  try {
    parsed = JSON.parse(existing);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    return undefined;
  const config = parsed as {
    plugin?: unknown;
    instructions?: unknown;
    permission?: unknown;
    agent?: unknown;
  };
  const plugins = Array.isArray(config.plugin) ? config.plugin : [];
  return JSON.stringify({
    ...config,
    ...plugin(plugins),
    ...extra(config),
  });
}

/** What a tab loses when the developer's OPENCODE_CONFIG_CONTENT is not a JSON object, for the warning. */
export function lostConfig(
  denied: number,
  brain: boolean,
  folders = false,
): string {
  const lost = [
    ...(denied > 0
      ? [`${denied} secret file ${denied === 1 ? 'deny' : 'denies'}`]
      : []),
    ...(brain ? ["the brain folder's read access and edit deny"] : []),
    ...(folders ? ["the task folder's read access and edit denies"] : []),
  ];
  return `not applied: ${lost.length ? lost.join(', ') : 'the attention plugin'}`;
}
