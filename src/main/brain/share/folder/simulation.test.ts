/**
 * The simulation of the Teams-folder spec ("Verification"): two to five laptops share a brain through copies of one
 * folder, and a stand-in for OneDrive copies files between the copies late, in any order, sometimes the first half
 * of a file first, and holds one laptop back for a long stretch. Every choice comes from the seed, and the test's own
 * clock dates every commit, so a seed replays the same moves. At the end everything is delivered and every laptop
 * syncs until nothing moves, and then they must agree and nothing anyone sent may be lost.
 *
 * `SHELLIE_SIM_SEEDS=<n>` runs seeds 1 to n (3 by default); `SHELLIE_SIM_LOG=<file>` keeps the moves of seeds that
 * pass, `SHELLIE_SIM_KEEP=1` the laptops' folders.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { removeTree } from '../../../fsRetry';
import { GitClient } from '../../../services/GitClient';
import { templateFiles } from '../../templates';
import type { GitRun } from '../gitUtil';
import type { FolderBrain } from './changeFiles';
import { joinFolder, startFolderHeld, syncFolder } from './exchange';
import { CHANGES_DIR, MARKER, parseChangeFileName } from './layout';
import { commitRedone, openLosses } from './losses';
import { readRecord } from './record';

// real git, hundreds of subprocesses per seed: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 600_000, hookTimeout: 60_000 });

const git = new GitClient();
const MOVES = 36;
const FINAL_ROUNDS = 20;
const PAGES = Array.from({ length: 8 }, (_, i) => `wiki/p${i + 1}.md`);
const START = Date.parse('2026-12-17T08:00:00Z');
const PEOPLE = ['Anna', 'Bert', 'Carl', 'Dora', 'Emil'];
const ZONES = [
  'UTC',
  'Asia/Tokyo',
  'America/New_York',
  'Europe/Brussels',
  'Australia/Adelaide',
];
const STYLES = ['merge', 'diff3', 'zdiff3', 'diff3', 'merge'];
const DIFFS = ['myers', 'patience', 'histogram', 'minimal', 'myers'];

/** Over seeds 1 to 3 (the ones CI runs): syncs that left a file waiting, cut short or for an earlier one, that a later sync read. */
const healed = { half: new Set<string>(), earlier: new Set<string>() };

const savedTz = process.env.TZ;
afterAll(() => {
  if (savedTz === undefined) delete process.env.TZ;
  else process.env.TZ = savedTz;
});

/** mulberry32: a few lines, no dependency, the same numbers everywhere. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates with the seeded generator. */
function shuffle<T>(xs: T[], rng: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const PAGE = (title: string) =>
  `---\ntype: topic\n---\n# ${title}\n\nfirst line\n`;

const linesOf = (text: string) => text.replace(/\r/g, '').split('\n');
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');

type Laptop = {
  id: string;
  person: string;
  tz: string;
  keeper: boolean;
  /** this laptop's copy of the shared folder */
  copy: string;
  dir: string;
  work: string;
  git: GitRun;
  /** null until joined */
  b: FolderBrain | null;
  /** stays away for good */
  gone: boolean;
};

/** A file as its writer put it in its own subfolder. */
type Shipped = { owner: string; rel: string; bytes: Buffer };
type Pending = { file: Shipped; to: string; half: boolean };

type JobDone = { who: string; commit: string; source: string; pages: string[] };
type EditDone = { who: string; commit: string; page: string; text: string };
type SyncDone = { who: string; commit: string; value: string };

async function runSeed(seed: number): Promise<string[]> {
  const rng = random(seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rng() * xs.length)];
  const moves: string[] = [];
  let clock = START;
  const at = () => `@${Math.floor(clock / 1000)} +0000`;
  const stamp = () => `t+${Math.round((clock - START) / 60_000)}m`;
  const log = (s: string) => moves.push(`${stamp()} ${s}`);

  const tmp = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), `shellie-sim-${seed}-`)),
  );
  const laptops: Laptop[] = [];
  const shipped: Shipped[] = [];
  let pending: Pending[] = [];
  /** What OneDrive put in each copy: '<to> <rel>' to the bytes' hash. */
  const delivered = new Map<string, string>();
  const violations: string[] = [];
  const jobs: JobDone[] = [];
  const edits: EditDone[] = [];
  const syncs: SyncDone[] = [];
  /** Every line a sync made, by its heads. */
  const linesMade = new Map<string, { id: string; line: string }>();
  let sourceCount = 0;
  let editCount = 0;
  let root = '';

  // one laptop held back for a long stretch of moves
  const withheld = {
    from: 4 + Math.floor(rng() * 12),
    length: 10 + Math.floor(rng() * 10),
    id: '',
  };
  // in some seeds the first laptop besides the keeper that loses work stays away for good after that sync
  const leaver = rng() < 0.5;
  let left = false;
  let move = 0;

  const isHeld = (id: string) =>
    withheld.id === id &&
    move >= withheld.from &&
    move < withheld.from + withheld.length;

  const gitOf = (l: { tz: string }): GitRun => ({
    run: (cwd, args, o = {}) => {
      process.env.TZ = l.tz;
      // every commit is dated by the test's clock (the line's merges set their own, which win)
      return git.run(cwd, args, {
        ...o,
        env: { GIT_AUTHOR_DATE: at(), GIT_COMMITTER_DATE: at(), ...o.env },
      });
    },
  });

  const newLaptop = async (n: number): Promise<Laptop> => {
    const person = PEOPLE[n];
    const id = `${person.toLowerCase()}-${(0xa1b2c3 + n * 0x1111).toString(16)}`;
    const copy = path.join(tmp, id, 'OneDrive', 'Shellie brain - Webshop');
    await fs.mkdir(path.join(copy, CHANGES_DIR), { recursive: true });
    const l: Laptop = {
      id,
      person,
      tz: ZONES[n],
      keeper: n === 0,
      copy,
      dir: path.join(tmp, id, 'brain'),
      work: path.join(tmp, id, 'work'),
      git: gitOf({ tz: ZONES[n] }),
      b: null,
      gone: false,
    };
    laptops.push(l);
    return l;
  };

  const setUp = async (l: Laptop, n: number) => {
    for (const [k, v] of [
      ['user.name', l.person],
      ['user.email', `${l.id}@install.shellie`],
      ['merge.conflictStyle', STYLES[n]],
      ['diff.algorithm', DIFFS[n]],
    ])
      await l.git.run(l.dir, ['config', '--local', k, v]);
  };

  /** Files under `dir`, relative with forward slashes; names starting with '.' (temporary files) left out. */
  const filesIn = async (dir: string): Promise<string[]> => {
    const out: string[] = [];
    const walk = async (d: string, rel: string): Promise<void> => {
      for (const e of await fs
        .readdir(d, { withFileTypes: true })
        .catch(() => [])) {
        if (e.name.startsWith('.')) continue;
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(path.join(d, e.name), r);
        else out.push(r);
      }
    };
    await walk(dir, '');
    return out.sort();
  };

  /**
   * After a laptop ran: its new files go to OneDrive for the others, and its copy holds nothing it may not have
   * written. In its own subfolder a name keeps its bytes for ever; elsewhere only what OneDrive brought is there.
   */
  const collect = async (l: Laptop) => {
    const base = path.join(l.copy, CHANGES_DIR);
    const now = await filesIn(base);
    for (const s of shipped.filter((x) => x.owner === l.id))
      if (!now.includes(s.rel)) violations.push(`${l.id} removed ${s.rel}`);
    for (const key of delivered.keys()) {
      const [to, rel] = key.split(' ');
      if (to === l.id && !now.includes(rel))
        violations.push(`${l.id} removed ${rel}`);
    }
    for (const rel of now) {
      const bytes = await fs.readFile(path.join(base, ...rel.split('/')));
      if (rel === MARKER) {
        if (hash(bytes) !== markerHash)
          violations.push(`${l.id} changed the marker`);
        continue;
      }
      if (rel.split('/')[0] === l.id) {
        const known = shipped.find((s) => s.rel === rel);
        if (known) {
          if (!known.bytes.equals(bytes))
            violations.push(`${l.id} wrote ${rel} twice`);
          continue;
        }
        if (!parseChangeFileName(rel.split('/').pop() ?? ''))
          violations.push(`${l.id} wrote a file of another name: ${rel}`);
        const s: Shipped = { owner: l.id, rel, bytes };
        shipped.push(s);
        for (const o of laptops)
          if (o !== l && !o.gone)
            pending.push({ file: s, to: o.id, half: false });
        log(`  ${l.id} wrote ${rel}`);
      } else if (delivered.get(`${l.id} ${rel}`) !== hash(bytes))
        violations.push(`${l.id} wrote ${rel} outside its own subfolder`);
    }
  };
  let markerHash = '';

  /** OneDrive puts one file in a copy: the first half first sometimes, under its final name. */
  const deliver = async (p: Pending, whole = false) => {
    const to = laptops.find((l) => l.id === p.to)!;
    const target = path.join(to.copy, CHANGES_DIR, ...p.file.rel.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true });
    const half = !whole && !p.half && rng() < 0.3;
    const bytes = half
      ? p.file.bytes.subarray(0, Math.floor(p.file.bytes.length / 2))
      : p.file.bytes;
    await fs.writeFile(target, bytes);
    delivered.set(`${to.id} ${p.file.rel}`, hash(bytes));
    if (half) p.half = true;
    else pending = pending.filter((x) => x !== p);
    log(`deliver ${p.file.rel} -> ${to.id}${half ? ' (first half)' : ''}`);
  };

  const deliverAll = async () => {
    pending = pending.filter((p) => !laptops.find((l) => l.id === p.to)?.gone);
    for (const p of pending) await deliver(p, true);
  };

  /** OneDrive half-way: about half of what is pending, in mixed order, some of it cut short. */
  const deliverSome = async () => {
    pending = pending.filter((p) => !laptops.find((l) => l.id === p.to)?.gone);
    for (const p of shuffle(pending, rng)) if (rng() < 0.5) await deliver(p);
  };

  /** A commit on the laptop's branch by its install, dated by the clock. */
  const commit = async (
    l: Laptop,
    files: Record<string, string>,
    subject: string,
  ): Promise<string> => {
    for (const [rel, text] of Object.entries(files)) {
      await fs.writeFile(path.join(l.dir, ...rel.split('/')), text);
      await l.git.run(l.dir, ['add', '--', rel]);
    }
    await l.git.run(l.dir, ['commit', '-q', '--no-verify', '-m', subject]);
    return (await l.git.run(l.dir, ['rev-parse', 'HEAD'])).trim();
  };
  const readPage = (l: Laptop, rel: string) =>
    fs.readFile(path.join(l.dir, ...rel.split('/')), 'utf8');

  /** A job's commit: its source's name on each page that lacks it, and the source in `captured`. */
  const runJob = async (l: Laptop, source: string, pages: string[]) => {
    const files: Record<string, string> = {};
    for (const p of pages) {
      const text = await readPage(l, p);
      if (!linesOf(text).includes(source)) files[p] = `${text}${source}\n`;
    }
    if (!Object.keys(files).length) return null;
    const state = JSON.parse(await readPage(l, 'brain/state.json'));
    state.captured = {
      ...state.captured,
      [source]: { at: new Date(clock).toISOString(), sessionId: null },
    };
    files['brain/state.json'] = `${JSON.stringify(state, null, 2)}\n`;
    const c = await commit(l, files, `Brain: capture ${source}`);
    const touched = Object.keys(files).filter((f) => f.startsWith('wiki/'));
    jobs.push({ who: l.id, commit: c, source, pages: touched });
    return { commit: c, touched };
  };

  /** Files a sync left waiting, by '<laptop> <rel>': the sync that did, and whether the file was cut short then. */
  const waits = new Map<string, { sync: number; kind: 'half' | 'earlier' }>();
  let syncCount = 0;
  /** How often each source was run again. */
  const reruns = new Map<string, number>();

  const pagesOf = (source: string) => [
    ...new Set(jobs.filter((j) => j.source === source).flatMap((j) => j.pages)),
  ];

  /** One sync, as the caller of `syncFolder` does it: due losses are run again, then marked redone. */
  const sync = async (l: Laptop): Promise<{ sent: number; redid: number }> => {
    const r = await syncFolder(l.b!, {
      me: { installId: l.id, keeper: l.keeper },
      now: new Date(clock),
      mayStillSend: async () => true,
      // an hour, not the working day of the app: the clock here covers hours
      keeperDue: (seen) => new Date(seen.getTime() + 60 * 60_000),
    });
    log(
      `sync ${l.id}: ${r.outcome}, sent ${r.sent}, read ${r.read}, waiting ${r.waiting.length}, ` +
        `${r.moved ? 'moved to ' : 'at '}${r.line?.slice(0, 8) ?? '-'}` +
        (r.losses.length
          ? `, due ${r.losses.map((x) => `${x.job.source}@${x.commit.slice(0, 8)}`).join(' ')}`
          : ''),
    );
    await collect(l);
    if (r.outcome !== 'ok') throw new Error(`${l.id}: sync ended ${r.outcome}`);
    // files left waiting, and those an earlier sync left waiting that are read now
    const syncNo = ++syncCount;
    for (const w of r.waiting) {
      const key = `${l.id} ${w.file.rel}`;
      if (waits.has(key)) continue;
      const whole = shipped.find((x) => x.rel === w.file.rel)!.bytes;
      const kind = delivered.get(key) === hash(whole) ? 'earlier' : 'half';
      waits.set(key, { sync: syncNo, kind });
    }
    const read = new Set((await readRecord(git, l.dir)).read);
    for (const [key, w] of waits) {
      const [who, rel] = key.split(' ');
      if (who !== l.id || !read.has(rel)) continue;
      waits.delete(key);
      log(`  ${l.id} read ${rel}, left waiting (${w.kind}) by sync ${w.sync}`);
      if (seed <= 3) healed[w.kind].add(`${seed} ${w.sync}`);
    }
    // the same heads make the same line, on whichever laptop and whenever
    if (r.line) {
      const heads = (
        await git.run(l.dir, [
          'for-each-ref',
          '--format=%(objectname)',
          'refs/shellie/heads/',
        ])
      )
        .split('\n')
        .filter(Boolean)
        .sort()
        .join(' ');
      const seen = linesMade.get(heads);
      if (seen && seen.line !== r.line)
        throw new Error(
          `${l.id} made ${r.line.slice(0, 8)} of the heads ${seen.id} made ${seen.line.slice(0, 8)} of`,
        );
      linesMade.set(heads, { id: l.id, line: r.line });
    }
    if (!r.losses.length) return { sent: r.sent, redid: 0 };
    if (leaver && !left && !l.keeper) {
      left = true;
      l.gone = true;
      log(`${l.id} stays away for good`);
      return { sent: r.sent, redid: 0 };
    }
    // a loss names every page of its job that lacks the job's source in the line
    for (const loss of r.losses) {
      const source = loss.job.source ?? '';
      const job = jobs.find((j) => j.commit === loss.commit);
      for (const p of job?.pages ?? [])
        if (!linesOf(await readPage(l, p)).includes(source))
          expect(
            loss.paths,
            `the loss of ${loss.commit.slice(0, 8)} names ${p}`,
          ).toContain(p);
    }
    for (const loss of r.losses) {
      const source = loss.job.source;
      if (loss.job.kind !== 'capture' || !source)
        throw new Error(`a loss of no capture: ${loss.commit}`);
      reruns.set(source, (reruns.get(source) ?? 0) + 1);
      const pages = [...new Set([...pagesOf(source), ...loss.paths])].sort();
      const done = await runJob(l, source, pages);
      log(
        `  ${l.id} runs ${source} again${done ? ` -> ${done.commit.slice(0, 8)} on ${done.touched.join(', ')}` : ': nothing left to add'}`,
      );
    }
    await commitRedone(
      l.git,
      l.dir,
      r.losses.map((x) => x.commit),
    );
    log(
      `  ${l.id} redone ${r.losses.map((x) => x.commit.slice(0, 8)).join(' ')}`,
    );
    return { sent: r.sent, redid: r.losses.length };
  };

  /** A joining laptop: its copy gets the marker, OneDrive starts bringing the rest, then it joins if it can. */
  const tryJoin = async (l: Laptop): Promise<boolean> => {
    try {
      const marker = await joinFolder(l.git, {
        folder: l.copy,
        dir: l.dir,
        work: l.work,
        now: new Date(clock),
      });
      l.b = {
        git: l.git,
        dir: l.dir,
        folder: l.copy,
        work: l.work,
        installDir: l.id,
        root: marker.root,
      };
      await setUp(l, laptops.indexOf(l));
      log(
        `join ${l.id}: at ${(await l.git.run(l.dir, ['rev-parse', 'HEAD'])).trim().slice(0, 8)}`,
      );
      return true;
    } catch (e) {
      if (!/have not arrived/.test((e as Error).message)) throw e;
      log(`join ${l.id}: the files have not arrived`);
      return false;
    }
  };

  const newJoiner = async () => {
    const l = await newLaptop(laptops.length);
    const marker = await fs.readFile(
      path.join(laptops[0].copy, CHANGES_DIR, MARKER),
    );
    await fs.writeFile(path.join(l.copy, CHANGES_DIR, MARKER), marker);
    for (const s of shipped) pending.push({ file: s, to: l.id, half: false });
    for (const p of pending.filter((x) => x.to === l.id))
      if (!isHeld(p.file.owner) && rng() < 0.7) await deliver(p);
    await tryJoin(l);
  };

  try {
    // the keeper's laptop starts the folder from a brain with eight pages
    const k = await newLaptop(0);
    await fs.mkdir(k.dir, { recursive: true });
    for (const f of [
      ...templateFiles('Webshop'),
      ...PAGES.map((p, i) => ({ path: p, content: PAGE(`P${i + 1}`) })),
      { path: 'sources/.gitkeep', content: '' },
    ]) {
      const p = path.join(k.dir, ...f.path.split('/'));
      await fs.mkdir(path.dirname(p), { recursive: true });
      await fs.writeFile(p, f.content);
    }
    await k.git.run(k.dir, ['init', '-q', '-b', 'main']);
    await k.git.run(k.dir, ['config', 'core.autocrlf', 'false']);
    await setUp(k, 0);
    await k.git.run(k.dir, ['add', '-A']);
    await k.git.run(k.dir, [
      'commit',
      '-q',
      '--no-verify',
      '-m',
      'Brain created',
    ]);
    const marker = await startFolderHeld(
      {
        git: k.git,
        dir: k.dir,
        folder: k.copy,
        work: k.work,
        installDir: k.id,
      },
      {
        id: 'brain-1',
        name: 'Webshop',
        organizationUrl: 'https://dev.azure.com/org',
        project: 'Webshop',
        sharedBy: k.person,
        sharedAt: new Date(clock).toISOString(),
      },
    );
    root = marker.root;
    k.b = {
      git: k.git,
      dir: k.dir,
      folder: k.copy,
      work: k.work,
      installDir: k.id,
      root,
    };
    markerHash = hash(
      await fs.readFile(path.join(k.copy, CHANGES_DIR, MARKER)),
    );
    log(
      `start ${k.id} (keeper) at ${root.slice(0, 8)}${leaver ? ', one laptop will leave' : ''}`,
    );
    await collect(k);

    for (move = 0; move < MOVES; move++) {
      clock += (1 + Math.floor(rng() * 15)) * 60_000;
      const live = laptops.filter((l) => l.b && !l.gone);
      if (move === withheld.from) {
        withheld.id = pick(live).id;
        log(`OneDrive holds ${withheld.id} back for ${withheld.length} moves`);
      }
      const waitingJoiner = laptops.find((l) => !l.b && !l.gone);
      const r = rng();
      if (move === 0 || (r < 0.1 && (waitingJoiner || laptops.length < 5))) {
        if (waitingJoiner) await tryJoin(waitingJoiner);
        else if (laptops.length < 5) await newJoiner();
        continue;
      }
      if (r < 0.3) {
        const open = pending.filter(
          (p) =>
            !isHeld(p.to) &&
            !isHeld(p.file.owner) &&
            !laptops.find((l) => l.id === p.to)?.gone,
        );
        if (!open.length) log('deliver: nothing to deliver');
        let to: Laptop | undefined;
        for (let n = 1 + Math.floor(rng() * 4); n > 0 && open.length; n--) {
          const p = open.splice(Math.floor(rng() * open.length), 1)[0];
          await deliver(p);
          to = laptops.find((l) => l.id === p.to);
        }
        // now and then the laptop that got a file syncs at once, half file or not
        if (to?.b && !to.gone && rng() < 0.5) await sync(to);
        continue;
      }
      const l = pick(live);
      if (r < 0.48) {
        const page = pick(PAGES);
        const text = `${l.person} wrote ${++editCount}`;
        const lines = linesOf(await readPage(l, page));
        // at the end, or under the title
        const where = rng() < 0.6 ? lines.length - 1 : 5;
        lines.splice(where, 0, text);
        const c = await commit(
          l,
          { [page]: lines.join('\n') },
          `${l.person}'s edit ${editCount}`,
        );
        edits.push({ who: l.id, commit: c, page, text });
        log(`edit ${l.id}: "${text}" on ${page} -> ${c.slice(0, 8)}`);
      } else if (r < 0.68) {
        const source = `sources/${++sourceCount}.md`;
        const count = 1 + Math.floor(rng() * 3);
        const pages = shuffle(PAGES, rng).slice(0, count).sort();
        const done = await runJob(l, source, pages);
        log(
          `job ${l.id}: ${source} on ${pages.join(', ')} -> ${done?.commit.slice(0, 8)}`,
        );
      } else if (r < 0.76) {
        const value = (await l.git.run(l.dir, ['rev-parse', 'HEAD'])).trim();
        const state = JSON.parse(await readPage(l, 'brain/state.json'));
        state.lastSyncCommit = value;
        const c = await commit(
          l,
          { 'brain/state.json': `${JSON.stringify(state, null, 2)}\n` },
          'Brain: sync',
        );
        syncs.push({ who: l.id, commit: c, value });
        log(`lastSyncCommit ${l.id}: ${value.slice(0, 8)} -> ${c.slice(0, 8)}`);
      } else await sync(l);
    }

    // the end: everything delivered, every laptop syncs in turn until a round changes nothing
    move = MOVES + withheld.length + 1;
    log('-- the end --');
    let quiet = false;
    for (let round = 0; round < FINAL_ROUNDS && !quiet; round++) {
      let busy = false;
      for (const l of laptops.filter((x) => !x.gone)) {
        // the first two rounds get part of what is pending, some cut short; then everything, whole
        if (round < 2) await deliverSome();
        else await deliverAll();
        clock += 30 * 60_000;
        if (!l.b) {
          busy = (await tryJoin(l)) || busy;
          continue;
        }
        const r = await sync(l);
        if (r.sent || r.redid) busy = true;
      }
      if (round < 2) continue;
      await deliverAll();
      const anyone = laptops.find((l) => l.b && !l.gone)!;
      const open = await openLosses(git, anyone.dir, 'HEAD');
      quiet = !busy && !open.length && laptops.every((l) => l.gone || l.b);
    }
    const runs = [...reruns.values()];
    log(
      `run again: ${runs.length} sources, at most ${Math.max(0, ...runs)} times, ${runs.reduce((a, b) => a + b, 0)} runs`,
    );
    expect(quiet, `a quiet round within ${FINAL_ROUNDS}`).toBe(true);

    // what counts: everything of the laptops still here, and what the one that left had sent
    const live = laptops.filter((l) => !l.gone);
    const gone = laptops.filter((l) => l.gone);
    const sentBy = new Map<string, string[]>();
    for (const l of gone)
      sentBy.set(
        l.id,
        (
          await git.run(l.dir, [
            'for-each-ref',
            '--format=%(objectname)',
            'refs/shellie/heads/',
          ])
        )
          .split('\n')
          .filter(Boolean),
      );
    const ancestor = (dir: string, a: string, b: string) =>
      git.run(dir, ['merge-base', '--is-ancestor', a, b]).then(
        () => true,
        () => false,
      );
    const counts = async (x: { who: string; commit: string }) => {
      const heads = sentBy.get(x.who);
      if (!heads) return true;
      const owner = laptops.find((l) => l.id === x.who)!;
      for (const h of heads)
        if (await ancestor(owner.dir, x.commit, h)) return true;
      return false;
    };

    const k0 = live[0];
    expect(
      live.every((l) => l.b),
      'every laptop joined',
    ).toBe(true);
    const heads = await Promise.all(
      live.map(async (l) =>
        (await git.run(l.dir, ['rev-parse', 'HEAD'])).trim(),
      ),
    );
    log(
      `heads: ${live.map((l, i) => `${l.id} ${heads[i].slice(0, 8)}`).join(', ')}`,
    );
    expect(new Set(heads).size, 'every laptop has the same HEAD').toBe(1);
    const head = heads[0];
    for (const l of live)
      expect(
        await git.run(l.dir, [
          'status',
          '--porcelain',
          '--untracked-files=all',
        ]),
        `${l.id} has a clean tree`,
      ).toBe('');

    for (const s of shipped) {
      const file = path.join(
        laptops.find((l) => l.id === s.owner)!.copy,
        CHANGES_DIR,
        ...s.rel.split('/'),
      );
      const tip = (await git.run(k0.dir, ['bundle', 'list-heads', file]))
        .trim()
        .split(' ')[0];
      const parents = (
        await git.run(k0.dir, ['rev-list', '--no-walk', '--parents', tip])
      )
        .trim()
        .split(' ');
      expect(
        parents.length,
        `the tip of ${s.rel} is no merge`,
      ).toBeLessThanOrEqual(2);
    }

    expect(await openLosses(git, k0.dir, head), 'no loss is open').toEqual([]);

    const show = (rel: string) =>
      git.run(k0.dir, ['-c', 'core.quotepath=off', 'show', `${head}:${rel}`]);
    const notes = (
      await git.run(k0.dir, [
        '-c',
        'core.quotepath=off',
        'ls-tree',
        '-r',
        '--name-only',
        head,
        '--',
        'sources/notes',
      ])
    )
      .split('\n')
      .filter(Boolean);
    const noteLines = new Set<string>();
    for (const n of notes)
      for (const x of linesOf(await show(n))) noteLines.add(x);

    for (const j of jobs) {
      if (!(await counts(j))) continue;
      expect(
        await ancestor(k0.dir, j.commit, head),
        `job ${j.commit} is in the line`,
      ).toBe(true);
      for (const p of j.pages)
        expect(linesOf(await show(p)), `${j.source} on ${p}`).toContain(
          j.source,
        );
    }
    for (const e of edits) {
      if (!(await counts(e))) continue;
      expect(
        await ancestor(k0.dir, e.commit, head),
        `edit ${e.commit} is in the line`,
      ).toBe(true);
      const onPage = linesOf(await show(e.page)).includes(e.text);
      expect(
        onPage || noteLines.has(e.text),
        `"${e.text}" on ${e.page} or in a note`,
      ).toBe(true);
    }
    for (const s of syncs) {
      if (!(await counts(s))) continue;
      for (const l of live)
        expect(
          await git.run(l.dir, ['cat-file', '-e', `${s.value}^{commit}`]).then(
            () => true,
            () => false,
          ),
          `lastSyncCommit ${s.value} on ${l.id}`,
        ).toBe(true);
    }
    for (const l of live) await collect(l);
    expect(
      violations,
      'the folder only grows, each in its own subfolder',
    ).toEqual([]);
    return moves;
  } catch (e) {
    const err = e as Error;
    err.message = `seed ${seed}\n${moves.join('\n')}\n\n${err.message}`;
    throw err;
  } finally {
    if (!process.env.SHELLIE_SIM_KEEP)
      await removeTree(tmp).catch(() => undefined);
  }
}

const seeds = Array.from(
  { length: Math.max(1, Number(process.env.SHELLIE_SIM_SEEDS) || 3) },
  (_, i) => i + 1,
);

describe('the folder exchange, simulated', () => {
  it.each(seeds)(
    'laptops agree, whatever the delivery (seed %i)',
    async (seed) => {
      const moves = await runSeed(seed);
      // SHELLIE_SIM_LOG=<file>: the moves of every seed that passed, for reading what a run did
      if (process.env.SHELLIE_SIM_LOG)
        await fs.appendFile(
          process.env.SHELLIE_SIM_LOG,
          `seed ${seed}\n${moves.join('\n')}\n\n`,
        );
    },
  );

  // after the seeds: what CI runs must meet files that wait and are read later
  it.skipIf(![1, 2, 3].every((n) => seeds.includes(n)))(
    'seeds 1 to 3 leave half files and files before their earlier ones waiting, and read them later',
    () => {
      expect(
        healed.half.size,
        'syncs that left a half file',
      ).toBeGreaterThanOrEqual(3);
      expect(
        healed.earlier.size,
        'syncs that left a file for an earlier one',
      ).toBeGreaterThanOrEqual(3);
    },
  );
});
