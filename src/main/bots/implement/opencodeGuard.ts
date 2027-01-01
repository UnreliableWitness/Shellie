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

/** What both guards (`opencodeWriteGuard.ts` has the other) know of files, and of the tools that change them. */
export const GUARD_PATHS = String.raw`  const same = (p) => p.normalize('NFC').toLowerCase();
  // All that a disk can take for the same name (sameName in claudeProtected.ts). Only to close a file: never to say where one is.
  const alike = (p) => p.replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFKC').toUpperCase().toLowerCase();
  const posix = process.platform !== 'win32';
  // What the disk said, for one tool call: the next one can find other files and links.
  const known = new Map();
  const lists = new Map();
  const fresh = () => { known.clear(); lists.clear(); };
  // A name that a system can only read in one way: no short name of Windows, no letters with two forms.
  const PLAIN = /^[\w.-]*\w$/;
  // The names in a folder; null when the list does not say all, or for the first few: a folder can be large.
  const listOf = (dir) => {
    const seen = lists.get(dir) ?? 0;
    if (typeof seen === 'number' && seen < 5) {
      lists.set(dir, seen + 1);
      return null;
    }
    if (typeof seen === 'number') {
      let list = null;
      try {
        const all = fs.readdirSync(dir);
        // The root of a Mac has names it does not list, and folders that look empty.
        if (dir !== path.dirname(dir) && !/^\/(\.|dev\b)/.test(dir) && !all.some((n) => /[^\x00-\x7f]/.test(n))) list = new Set(all.map((n) => n.toLowerCase()));
      } catch {}
      lists.set(dir, list);
    }
    return lists.get(dir);
  };
  // The real path, also of a file that is not there yet.
  const look = (p) => {
    // No system opens a longer path.
    if (p.length > (posix ? 4096 : 32767)) return { is: false, at: p };
    const todo = [];
    let at = p;
    for (; !known.has(at); at = path.dirname(at)) {
      todo.push(at);
      if (path.dirname(at) === at) break;
    }
    for (const one of todo.reverse()) {
      const dir = path.dirname(one);
      let found = null;
      if (dir === one || !isAbsent(dir, path.basename(one))) try { found = fs.realpathSync.native(one); } catch {}
      known.set(one, { is: found !== null, at: found ?? (dir === one ? one : path.join(known.get(dir).at, path.basename(one))) });
    }
    return known.get(p);
  };
  // Surely not there, so no link either.
  const isAbsent = (dir, name) => !look(dir).is || (PLAIN.test(name) && listOf(dir)?.has(name.toLowerCase()) === false);
  const real = (p) => look(p).at;
  const both = (p) => [...new Set([p, real(p)])].map(same);
  const within = (root, f) => f === root || f.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
  const no = (why) => { throw new Error('Shellie does not allow this: ' + why); };
  const WRITERS = ['write', 'edit', 'multiedit', 'patch', 'apply_patch'];
  const PATCHERS = ['patch', 'apply_patch'];
  // The files that a patch names, as OpenCode reads it; null when it names none or has a line of an unknown kind.
  const patched = (text) => {
    const files = [];
    for (const line of typeof text === 'string' ? text.trim().split('\n') : []) {
      if (!line.startsWith('***') || /^\*\*\* (Begin Patch|End Patch|End of File)\s*$/.test(line)) continue;
      const name = /^\*\*\* (?:Add File|Update File|Delete File|Move to):([^]*)$/.exec(line)?.[1].trim();
      if (!name) return null;
      files.push(name);
    }
    return files.length ? files : null;
  };
  // The files that a call names.
  const named = (args) => [args?.filePath, args?.path].filter((p) => typeof p === 'string');
  // Takes the hidden files out of what a search found.
  const sift = (tool, out, isHidden) => {
    if (typeof out?.output !== 'string') return;
    fresh();
    let hides = false;
    let hid = false;
    const lines = out.output.split('\n').filter((l) => {
      // A search for text has the name of a file above its lines, one for names has a name on each line.
      const file = tool === 'grep' ? /^(\S.*):$/.exec(l)?.[1] : l;
      if (file && path.isAbsolute(file)) hides = isHidden(file);
      else if (tool !== 'grep') hides = false;
      hid ||= hides;
      return !hides;
    });
    if (!hid) return;
    // How many there were would tell whether a guess at what is hidden is right.
    out.output = lines.join('\n').replace(/^Found \d+ matches.*\n*/, '').trim() || 'No files found';
    if (out.metadata) for (const n of ['matches', 'count']) if (n in out.metadata) out.metadata = { ...out.metadata, [n]: 0 };
  };`;

/** Plain JS with one export: OpenCode refuses a module that exports anything but plugins. `guard.json` lies beside it. */
export const GUARD_SOURCE = String.raw`// Written by Shellie for one run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const ShellieGuard = async ({ directory, worktree }) => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const o = JSON.parse(fs.readFileSync(path.join(here, 'guard.json'), 'utf8'));
${GUARD_PATHS}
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
  const mayRead = (p) => {
    if (isSecret(p)) no('the file holds a secret');
    if (read && isOutside(read, p)) no('it is outside the folders of this review');
  };
  // OpenCode's own files are not changed during a run.
  const OWN = /(^|[\\/])(\.opencode|opencode\.jsonc?)([\\/]|$)/i;
  const isOwn = (f) => write.some((w) => within(w, f) && OWN.test(alike(path.relative(w, f))));
  const mayWrite = (p) => {
    if (isSecret(p)) no('the file holds a secret');
    if (isOutside(write, p)) no('it is outside the folders you may write in');
    if (keep.some((k) => both(path.resolve(directory, p)).some((f) => within(k, f)))) no('this file is not yours to change');
    if (both(path.resolve(directory, p)).some(isOwn)) no("OpenCode's own files cannot be changed in this build. Leave them and say so in your report.");
  };
  // A file is named without an @ in a helper's prompt.
  const attaches = (prompt) => {
    for (let i = prompt.indexOf('@'); i >= 0; i = prompt.indexOf('@', i + 1)) {
      const name = /^\.?[^\s\x60,.]*(?:\.[^\s\x60,.]+)*/.exec(prompt.slice(i + 1))[0];
      if (!name) continue;
      const at = name.startsWith('~/') ? [path.join(os.homedir(), name.slice(2))] : [directory, worktree ?? directory].map((d) => path.resolve(d, name));
      if (at.some((p) => fs.existsSync(p))) return true;
    }
    return false;
  };
  // What a command names, as the shell would: a program or script that opens a file by itself is not seen.
  const env = { ...process.env, ...o.commandEnv };
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const names = new Set([...secrets.map((s) => s.at), ...o.secrets.map((s) => s.path), ...o.copies.map((c) => c.path)].map((p) => same(path.basename(path.normalize(p)))));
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
    if (!/\\|(^|\/)\.\.(\/|$)/.test(text)) return [path.resolve(from, text)];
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
    // Where it can stand: from each folder it may go to another or not. Of too many, those that are there and the last ones are kept.
    let dirs = [from];
    // Where it stands when every cd works.
    let now = from;
    let isLost = false;
    const fine = new Set();
    const isNamed = (text) => {
      const end = text.split(BLANK).at(-1);
      // Of a name that is itself in part unknown, nothing can be said.
      const whole = end === text || /^[\\/]/.test(end) ? end : end.replace(/^[^\\/]*/, '');
      return whole.split(/[\\/]/).some((x) => x && names.has(same(x)));
    };
    const closed = new Map();
    const isClosed = (dir) => {
      if (!closed.has(dir)) closed.set(dir, isSecret(dir));
      return closed.get(dir);
    };
    const isIn = (froms, text) => {
      const parts = text.replace(/^(\.\/+)+/, '').split('/');
      const isPlain = parts.every((x) => PLAIN.test(x) && !names.has(same(x)));
      return froms.some((dir) => {
        // A name nobody knows, of what is not there, is no secret and no link to one.
        if (isPlain && isAbsent(dir, parts[0]) && !isClosed(dir)) return false;
        const key = dir + BLANK + text;
        if (fine.has(key)) return false;
        if (places(dir, text).some(isSecret)) return true;
        fine.add(key);
        return false;
      });
    };
    const isOne = (word) => {
      const parts = new Set([word, ...word.split(/[=,:@]+/), ...(/^-\w/.test(word) ? [word.slice(2)] : [])]);
      return [...parts].some((p) => {
        if (!p) return false;
        const texts = /^~\+|pwd/i.test(p) ? dirs.map((dir) => [dir, expand(p, vars, dir)]) : [[null, expand(p, vars, from)]];
        return texts.some(([dir, text]) => {
          if (text.includes(BLANK)) return isNamed(text);
          if (path.isAbsolute(text)) return isIn([from], text);
          return (isLost && isNamed(text)) || isIn(dir ? [dir] : dirs, text);
        });
      });
    };
    const goTo = (word, stays) => {
      const next = [];
      for (const dir of [...dirs.filter((d) => d !== now), now]) {
        const text = expand(word, vars, dir);
        if (text.includes(BLANK)) isLost = true;
        else next.push(...places(dir, text).reverse());
      }
      if (stays && next.length && !expand(word, vars, now).includes(BLANK)) now = next.at(-1);
      // Only a folder that is there can hold a link; for the others the name says enough.
      const all = [...new Set([...dirs, ...next].reverse())].sort((a, b) => look(b).is - look(a).is);
      if (all.length > 10) isLost = true;
      dirs = [...new Set([now, from, ...all])].slice(0, 10);
    };
    const reads = (text, depth) => {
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
          if (goes === 'cd') goTo('~', true);
          goes = false;
          first = true;
          continue;
        }
        const set = /^(\w+)=([^]*)$/.exec(word);
        if (set) vars[set[1]] = expand(set[2], vars, from);
        if (goes && !/^-/.test(word)) {
          goTo(word, goes === 'cd');
          goes = false;
        } else if (first && /^(cd|chdir|pushd|sl|set-location|push-location)$/i.test(word)) goes = 'cd';
        else if (/^(-C|--cwd|--chdir|--directory|--prefix)$/.test(word)) goes = 'option';
        else if (/^--(cwd|chdir|directory|prefix)=/.test(word)) goTo(word.slice(word.indexOf('=') + 1), false);
        else if (goes === 'cd' && word === '-') goes = false;
        // After "then", "do" and the like, and after what is set for one command, a command begins as well.
        first = Boolean(set) || /^(then|do|else|if|while|until|builtin|command|exec|time|!|\{)$/.test(word);
        if (isOne(word)) return true;
        if (depth < 5 && /[\s;|&<>()"']/.test(word) && reads(word, depth + 1)) return true;
      }
      return inner.some((x) => reads(x, depth + 1));
    };
    const loose = command.split(/[\s"'\x60;|&<>()=]+/).filter(Boolean);
    // Twice: a folder that is gone to later can matter to what stands before it.
    for (let i = 0; i < 2; i++) {
      now = from;
      if (reads(command, 0)) return true;
    }
    return loose.some(isOne);
  };
  const tell = (line) => {
    try { fs.appendFileSync(o.events, JSON.stringify({ type: 'shellie', ...line }) + '\n', { mode: 0o600 }); } catch {}
  };
  const PUSH = /\bgit(\.exe)?['"]?(\s+(-[cC]\s*('[^']*'|"[^"]*"|\S+)|--?[\w-]+(=\S+)?))*\s+(push|send-pack|(subtree|lfs)\s+push)\b/;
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
      fresh();
      const at = named(args);
      const files = PATCHERS.includes(tool) ? patched(args?.patchText) : [];
      tell({
        says: 'start',
        call: callID,
        tool,
        input: {
          ...(typeof args?.command === 'string' ? { command: args.command } : {}),
          ...(typeof (at[0] ?? files?.[0]) === 'string' ? { filePath: path.resolve(directory, at[0] ?? files[0]) } : {}),
        },
      });
      if (WRITERS.includes(tool)) {
        if (!files) no('the patch cannot be read');
        for (const f of [...files, ...at]) mayWrite(f);
      } else for (const f of at) mayRead(f);
      if (tool === 'glob' && read && /(^|[\/,{])\.\.([\/,}]|$)|^[\/~]|^[A-Za-z]:/.test(String(args?.pattern ?? ''))) no('search inside the folders of this review');
      if (tool === 'task' && attaches(String(args?.prompt ?? ''))) no('name a file in a prompt without an @ before it');
      if (tool === 'bash') {
        const c = String(args?.command ?? '');
        const from = path.resolve(directory, args.workdir ?? '.');
        if (namesSecret(c, from)) no('the file holds a secret');
        if (PUSH.test(c)) no('Shellie does the pushing');
      }
    },
    'tool.execute.after': async ({ tool }, out) => {
      if (tool === 'grep') sift(tool, out, (file) => isSecret(file) || (read !== null && isOutside(read, file)));
    },
    'shell.env': async (_, out) => { Object.assign(out.env, o.commandEnv); },
  };
};
`;
