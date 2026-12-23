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
import os from 'node:os';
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
  // What a command names, as the shell would: a program or script that opens a file by itself is not seen.
  const env = { ...process.env, ...o.commandEnv };
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const posix = process.platform !== 'win32';
  const names = new Set([...o.secrets, ...o.copies].map((s) => same(path.basename(path.normalize(s.path)))));
  const BLANK = '\0'; // Stands for what cannot be worked out.
  const expand = (text, vars, cwd) => {
    const of = (name) => {
      if (/^pwd$/i.test(name)) return cwd ?? BLANK;
      const key = posix ? name : Object.keys(vars).find((k) => k.toLowerCase() === name.toLowerCase()) ?? name;
      return vars[key] ?? (/^home$/i.test(name) ? home : null);
    };
    return text
      .replace(/^~(?=$|[\\/])/, () => home)
      .replace(/^~\+/, () => cwd ?? BLANK)
      .replace(/^~(?=\w)/, () => path.dirname(home) + path.sep)
      .replace(/\$\{(?:env:)?(\w+)(?::?[-=]([^}]*))?\}|\$env:(\w+)|\$(\w+)|%(\w+)%/gi, (all, a, other, b, c, d) => of(a ?? b ?? c ?? d) ?? other ?? BLANK)
      .replace(/[$*?[\]{}]/g, BLANK);
  };
  // The system goes up from where a link leads, a program that tidies the path first from the link.
  const places = (from, text) => {
    let to = path.isAbsolute(text) ? path.parse(text).root : from;
    for (const part of text.slice(path.isAbsolute(text) ? to.length : 0).split(/[\\/]/)) to = part === '..' ? path.dirname(real(to)) : path.join(to, part);
    return [path.resolve(from, text), to];
  };
  // The words of a command; null where another one begins.
  const wordsOf = (text) => {
    const words = [];
    let word = null;
    let quote = '';
    const end = () => { if (word !== null) words.push(word); word = null; };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (posix && ch === '\\' && quote !== "'") {
        const next = text[++i] ?? '';
        if (next !== '\n') word = (word ?? '') + (quote && !/["\\$\x60]/.test(next) ? ch : '') + next;
      } else if (quote) {
        if (ch === quote) quote = '';
        else word += ch;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
        word ??= '';
      } else if (/[\s;|&<>()]/.test(ch)) {
        end();
        if (!/[ \t]/.test(ch)) words.push(null);
      } else word = (word ?? '') + ch;
    }
    end();
    return words;
  };
  const namesSecret = (command, from) => {
    const vars = { ...env };
    const dirs = [from];
    let isLost = false;
    // A command can hold a whole file. What is not a secret from one folder can be one from the next.
    const fine = new Set();
    const isOne = (word) => {
      if (fine.has(word)) return false;
      const parts = [word, ...word.split(/[=,:@]+/), ...(/^-\w/.test(word) ? [word.slice(2)] : [])];
      const found = parts.some((p) => p && dirs.some((dir) => {
        const text = expand(p, vars, dir);
        if (!text.includes(BLANK) && places(dir, text).some(isSecret)) return true;
        if (!text.includes(BLANK) && (!isLost || path.isAbsolute(text))) return false;
        const known = text.split(BLANK).at(-1);
        // Of a name that is itself in part unknown, nothing can be said.
        const whole = known === text || /^[\\/]/.test(known) ? known : known.replace(/^[^\\/]*/, '');
        return whole.split(/[\\/]/).some((x) => x && names.has(same(x)));
      }));
      if (!found && !/[$%]/.test(word)) fine.add(word);
      return found;
    };
    const goTo = (word) => {
      fine.clear();
      for (const dir of [...dirs]) {
        const text = expand(word, vars, dir);
        if (text.includes(BLANK) || dirs.length > 50) isLost = true;
        else for (const to of places(dir, text)) if (!dirs.includes(to)) dirs.push(to);
      }
    };
    const look = (text, depth) => {
      // What another command prints: that command is looked at by itself.
      const inner = [];
      let plain = text.replace(/\$\(\s*pwd(\s+-[LP])?\s*\)|\x60\s*pwd(\s+-[LP])?\s*\x60/g, '$$PWD');
      for (let before = ''; before !== plain; ) {
        before = plain;
        plain = plain.replace(/\$\(([^()]*)\)|\x60([^\x60]*)\x60/g, (_, a, b) => { inner.push(a ?? b); return BLANK; });
      }
      const words = wordsOf(plain);
      let goes = false;
      let first = true;
      for (const word of [...words, null]) {
        if (word === null) {
          if (goes === 'cd') goTo('~');
          goes = false;
          first = true;
          continue;
        }
        const set = /^(\w+)=([^]*)$/.exec(word);
        if (set) vars[set[1]] = expand(set[2], vars, from);
        if (goes && !/^-/.test(word)) {
          goTo(word);
          goes = false;
        } else if (first && /^(cd|chdir|pushd|sl|set-location|push-location)$/i.test(word)) goes = 'cd';
        else if (/^(-C|--cwd|--chdir|--directory|--prefix)$/.test(word)) goes = 'option';
        else if (/^--(cwd|chdir|directory|prefix)=/.test(word)) goTo(word.slice(word.indexOf('=') + 1));
        else if (goes === 'cd' && word === '-') goes = false;
        // After "then", "do" and the like, and after what is set for one command, a command begins as well.
        first = Boolean(set) || /^(then|do|else|if|while|until|builtin|command|exec|time|!|\{)$/.test(word);
        if (isOne(word)) return true;
        if (depth < 5 && /[\s;|&<>()"']/.test(word) && look(word, depth + 1)) return true;
      }
      return inner.some((x) => look(x, depth + 1));
    };
    const loose = command.split(/[\s"'\x60;|&<>()=]+/).filter(Boolean);
    // Twice: a folder that is gone to later can matter to what stands before it.
    return look(command, 0) || look(command, 0) || loose.some(isOne);
  };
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
        if (namesSecret(c, from)) no('the file holds a secret');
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
