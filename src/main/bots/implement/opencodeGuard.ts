/**
 * Shellie's own OpenCode plugin for a builder and a reviewer that nobody watches: what OpenCode's rules cannot say. It
 * compares files by their real path, and it is the one place OpenCode tells of a retry and of a tool that starts.
 *
 * The configuration denies the agents everything; the guard puts in what they may do. So without it nothing runs.
 */
export type GuardOptions = {
  /** Written when the guard is there. */
  ready: string;
  /** One JSON line for each thing it sees (`GuardLine`). */
  events: string;
  /** The rules of each agent, in OpenCode's own form. */
  agents: Record<string, unknown>;
  /** Files that hold a secret, with whole paths; `dir`: all in that folder. */
  secrets: { path: string; dir: boolean }[];
  /** The same files in every folder of `under`: worktrees that are made later. */
  copies: { under: string; path: string; dir: boolean }[];
  /** The only folders that may be read; null: any. */
  read: string[] | null;
  /** The only folders in which its tools for files may write. */
  write: string[];
  /** Files and folders in those that they may not. */
  keep: string[];
  /** The environment of each command. */
  commandEnv: Record<string, string>;
};

/** What the guard tells, as `{"type":"shellie", …}` a line. */
export type GuardLine =
  | { says: 'session'; id: string; parent: string | null }
  | {
      says: 'start';
      call: string;
      tool: string;
      /** Only what a page can be told with: a command, or the file. */
      input: Record<string, unknown>;
    }
  | { says: 'end'; call: string }
  | {
      says: 'retry';
      message: string;
      attempt: number;
      /** The time of the next try, in epoch ms. */
      next: number;
      /** OpenCode's own word for some limits. */
      why: string | null;
    }
  /** One request that is done, of the agent or a helper of it. */
  | { says: 'used'; message: string; model: string; tokens: unknown };

/** Plain JS with one export: OpenCode refuses a module that exports anything but plugins. `guard.json` lies beside it. */
export const GUARD_SOURCE = String.raw`// Written by Shellie for one run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const ShellieGuard = async ({ directory }) => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const o = JSON.parse(fs.readFileSync(path.join(here, 'guard.json'), 'utf8'));
  const same = (p) => p.normalize('NFC').toLowerCase();
  // The real path, also of a file that is not there yet.
  const real = (p) => {
    for (let at = p, rest = ''; ; ) {
      try { return path.join(fs.realpathSync.native(at), rest); } catch {}
      const up = path.dirname(at);
      if (up === at) return p;
      rest = path.join(path.basename(at), rest);
      at = up;
    }
  };
  const both = (p) => [...new Set([p, real(p)])].map(same);
  const within = (root, f) => f === root || f.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
  const holds = (at, dir, f) => f === at || (dir && within(at, f));
  const secrets = o.secrets.flatMap((s) => both(s.path).map((at) => ({ at, dir: s.dir })));
  const copies = o.copies.flatMap((c) => both(c.under).map((at) => ({ at, rest: same(path.normalize(c.path)), dir: c.dir })));
  const isSecret = (p) => both(path.resolve(directory, p)).some((f) =>
    secrets.some((s) => holds(s.at, s.dir, f)) ||
    copies.some((c) => {
      if (f === c.at || !within(c.at, f)) return false;
      const [, ...rest] = path.relative(c.at, f).split(path.sep);
      return holds(c.rest, c.dir, rest.join(path.sep));
    }));
  const rootsOf = (list) => list.map((r) => same(real(r)));
  const read = o.read && rootsOf(o.read);
  const write = rootsOf(o.write);
  const keep = o.keep.flatMap(both);
  const at = (p) => same(real(path.resolve(directory, p)));
  const isOutside = (roots, p) => !roots.some((r) => within(r, at(p)));
  const no = (why) => { throw new Error('Shellie does not allow this: ' + why); };
  const mayRead = (p) => {
    if (isSecret(p)) no('the file holds a secret');
    if (read && isOutside(read, p)) no('it is outside the folders of this review');
  };
  const mayWrite = (p) => {
    if (isSecret(p)) no('the file holds a secret');
    if (isOutside(write, p)) no('it is outside the folders you may write in');
    if (keep.some((k) => both(path.resolve(directory, p)).some((f) => within(k, f)))) no('this file is not yours to change');
  };
  const patched = (text) => [...String(text ?? '').matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)].map((m) => m[1].trim());
  const tell = (line) => {
    try { fs.appendFileSync(o.events, JSON.stringify({ type: 'shellie', ...line }) + '\n', { mode: 0o600 }); } catch {}
  };
  const PUSH = /\bgit(\.exe)?['"]?(\s+(-[cC]\s*('[^']*'|"[^"]*"|\S+)|--?[\w-]+(=\S+)?))*\s+(push|send-pack|(subtree|lfs)\s+push)\b/;
  const WRITERS = ['write', 'edit', 'multiedit', 'patch', 'apply_patch'];
  return {
    config: async (c) => {
      for (const [name, rules] of Object.entries(o.agents)) c.agent[name].permission = rules;
      fs.writeFileSync(o.ready, String(process.pid));
    },
    event: async ({ event }) => {
      const p = event.properties ?? {};
      if (event.type === 'session.created') tell({ says: 'session', id: p.info?.id ?? p.sessionID, parent: p.info?.parentID ?? null });
      if (event.type === 'session.status' && p.status?.type === 'retry')
        tell({ says: 'retry', message: String(p.status.message ?? ''), attempt: Number(p.status.attempt ?? 0), next: Number(p.status.next ?? 0), why: p.status.action?.reason ?? null });
      if (event.type === 'message.updated' && p.info?.role === 'assistant' && p.info.time?.completed)
        tell({ says: 'used', message: p.info.id, model: p.info.providerID + '/' + p.info.modelID, tokens: p.info.tokens });
      const part = p.part;
      if (event.type === 'message.part.updated' && part?.type === 'tool' && ['completed', 'error'].includes(part.state?.status)) tell({ says: 'end', call: part.callID });
    },
    'tool.execute.before': async ({ tool, callID }, { args }) => {
      const file = args?.filePath ?? args?.path;
      const files = tool === 'apply_patch' || tool === 'patch' ? patched(args?.patchText) : [];
      tell({
        says: 'start',
        call: callID,
        tool,
        input: {
          ...(typeof args?.command === 'string' ? { command: args.command } : {}),
          ...(typeof (file ?? files[0]) === 'string' ? { filePath: path.resolve(directory, file ?? files[0]) } : {}),
        },
      });
      if (WRITERS.includes(tool)) {
        for (const f of files) mayWrite(f);
        if (typeof file === 'string') mayWrite(file);
      } else if (typeof file === 'string') mayRead(file);
      if (tool === 'glob' && read && /(^|[\/,{])\.\.([\/,}]|$)|^[\/~]|^[A-Za-z]:/.test(String(args?.pattern ?? ''))) no('search inside the folders of this review');
      if (tool === 'bash') {
        const c = String(args?.command ?? '');
        const from = path.resolve(directory, args.workdir ?? '.');
        for (const w of c.split(/[\s"'\x60;|&<>()=]+/)) if (w && isSecret(path.resolve(from, w))) no('the file holds a secret');
        if (PUSH.test(c)) no('Shellie does the pushing');
      }
    },
    'tool.execute.after': async ({ tool }, out) => {
      if (tool !== 'grep' || typeof out?.output !== 'string') return;
      let hides = false;
      let hid = false;
      const lines = out.output.split('\n').filter((l) => {
        const file = l.slice(0, -1);
        if (/^\S.*:$/.test(l) && path.isAbsolute(file)) hides = isSecret(file) || (read !== null && isOutside(read, file));
        hid ||= hides;
        return !hides;
      });
      if (!hid) return;
      // How many there were would tell whether a guess at a secret is right.
      out.output = lines.join('\n').replace(/^Found \d+ matches.*\n*/, '').trim() || 'No files found';
      if (out.metadata) out.metadata = { ...out.metadata, matches: 0 };
    },
    'shell.env': async (_, out) => { Object.assign(out.env, o.commandEnv); },
  };
};
`;
