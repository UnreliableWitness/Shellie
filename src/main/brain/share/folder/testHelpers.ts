/** For the tests of the folder way: real brains that share one plain folder. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { BrainSchema, type BrainJob } from '../../../../shared/brain';
import type { ShareStep } from '../../../../shared/brainShare';
import { GitClient } from '../../../services/GitClient';
import { BrainStore } from '../../BrainStore';
import { scaffoldBrain } from '../../scaffold';
import type { FolderBrain } from './changeFiles';
import { joinFolder, startFolder } from './exchange';
import type { FolderJoinDeps } from './joinFromFolder';
import { readMarker } from './layout';
import { MarkerReads } from './markers';
import type { FolderShareDeps } from './shareFolder';

export const git = new GitClient();
export const now = new Date('2026-12-17T10:00:00.000Z');
export const T0 = Date.parse('2026-12-10T10:00:00Z') / 1000;

export const info = {
  id: 'brain-1',
  name: 'Webshop',
  organizationUrl: 'https://dev.azure.com/org',
  project: 'Webshop',
  sharedBy: 'Anna',
  sharedAt: now.toISOString(),
};

export const head = async (dir: string) =>
  (await git.run(dir, ['rev-parse', 'HEAD'])).trim();

/** A page's text; git for Windows checks pages out with its own line endings, which is as good. */
export const read = (b: FolderBrain, rel: string) =>
  fs.readFile(path.join(b.dir, rel), 'utf8').then(
    (text) => text.replaceAll('\r\n', '\n'),
    () => null,
  );

export const write = async (b: FolderBrain, rel: string, text: string) => {
  await fs.mkdir(path.dirname(path.join(b.dir, rel)), { recursive: true });
  await fs.writeFile(path.join(b.dir, rel), text);
};

/** A commit by the brain's install (`<id>@install.shellie`); `at` fixes its dates. */
export const commit = async (
  b: FolderBrain,
  rel: string,
  text: string,
  o: { subject?: string; at?: number } = {},
) => {
  await write(b, rel, text);
  await git.run(b.dir, ['add', '-f', '--', rel]);
  const who = b.installDir;
  const when = o.at === undefined ? {} : { at: `@${o.at} +0000` };
  await git.run(b.dir, ['commit', '-q', '-m', o.subject ?? rel], {
    env: {
      GIT_AUTHOR_NAME: who,
      GIT_AUTHOR_EMAIL: `${who}@install.shellie`,
      GIT_COMMITTER_NAME: who,
      GIT_COMMITTER_EMAIL: `${who}@install.shellie`,
      ...(when.at
        ? { GIT_AUTHOR_DATE: when.at, GIT_COMMITTER_DATE: when.at }
        : {}),
    },
  });
  return head(b.dir);
};

/** A's brain with a root commit, made the shared brain of `folder`. */
export async function starterIn(
  tmp: string,
  folder: string,
  o: { brain?: boolean; files?: Record<string, string> } = {},
): Promise<FolderBrain> {
  const dir = path.join(tmp, 'a');
  await fs.mkdir(dir, { recursive: true });
  await git.run(dir, ['init', '-q', '-b', 'main']);
  await git.run(dir, ['config', 'user.name', 'a']);
  await git.run(dir, ['config', 'user.email', 'a@install.shellie']);
  await fs.mkdir(path.join(dir, 'wiki'));
  await fs.writeFile(path.join(dir, 'wiki/index.md'), 'root\n');
  await fs.writeFile(path.join(dir, 'wiki/x.md'), 'x0\n');
  await fs.writeFile(path.join(dir, '.gitignore'), 'wiki/ignored*\n');
  if (o.brain ?? true) {
    await fs.writeFile(path.join(dir, 'SCHEMA.md'), 'schema\n');
    for (const s of ['capture', 'sync', 'lint', 'digest']) {
      await fs.mkdir(path.join(dir, '.claude/skills', s), { recursive: true });
      await fs.writeFile(path.join(dir, '.claude/skills', s, 'SKILL.md'), s);
    }
  }
  for (const [rel, text] of Object.entries(o.files ?? {})) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), text);
  }
  await git.run(dir, ['add', '.']);
  await git.run(dir, ['commit', '-q', '-m', 'Brain: created']);
  const b = {
    git,
    dir,
    folder,
    work: path.join(tmp, 'a-work'),
    installDir: 'a',
  };
  const marker = await startFolder(b, info);
  return { ...b, root: marker.root };
}

/** A colleague who joins from the folder. */
export async function joinerIn(
  tmp: string,
  name: string,
  folder: string,
): Promise<FolderBrain> {
  const dir = path.join(tmp, name);
  const work = path.join(tmp, `${name}-work`);
  const marker = await joinFolder(git, { folder, dir, work, now });
  await git.run(dir, ['config', 'user.name', name]);
  await git.run(dir, ['config', 'user.email', `${name}@install.shellie`]);
  return { git, dir, folder, work, installDir: name, root: marker.root };
}

/** The app's reads of brain files while the looks of a guide hang: more of them than may be open at once. */
export function withHungLooks(): MarkerReads {
  const reads = new MarkerReads((folder) =>
    folder.startsWith('hung')
      ? new Promise(() => undefined)
      : readMarker(folder),
  );
  for (const n of [1, 2, 3, 4])
    reads.read(`hung${n}`, 1).catch(() => undefined);
  return reads;
}

export const ORG = 'https://dev.azure.com/customer';

/** One person's Shellie: its own data folder and brains, a connection to the Webshop project, and no jobs. */
export async function machineIn(
  tmp: string,
  person: string,
  installId: string,
) {
  const userData = path.join(tmp, person.toLowerCase());
  await fs.mkdir(userData, { recursive: true });
  const brains = new BrainStore(path.join(userData, 'brains.json'));
  await brains.load();
  const jobs: BrainJob[] = [];
  const steps: ShareStep[] = [];
  const read: string[] = [];
  const connection = {
    id: `c-${installId}`,
    organizationUrl: ORG,
    project: 'Webshop',
    user: person,
  };
  const deps: FolderShareDeps & FolderJoinDeps = {
    brains,
    git,
    connections: { get: () => connection, list: () => [connection] },
    runner: {
      enqueue: (brainId, kind) => {
        const job = { id: `j${jobs.length}`, brainId, kind, status: 'queued' };
        jobs.push(job as BrainJob);
        return job as BrainJob;
      },
      jobs: () => jobs,
      running: () => false,
      markByHand: () => true,
    },
    installId: async () => installId,
    userData,
    workDir: (id) => path.join(userData, 'brain-work', id),
    markers: new MarkerReads(),
    progress: (_id, step) => steps.push(step),
    joinProgress: (p) => read.push(`${p.read}/${p.of}`),
    now: () => now,
  };
  /** A local brain with one page, not shared. */
  const addBrain = async (over: { id?: string; name?: string } = {}) => {
    const name = over.name ?? 'Webshop';
    const id = over.id ?? 'a';
    const dir = path.join(userData, 'local', id);
    await scaffoldBrain(git, dir, name);
    await fs.writeFile(path.join(dir, 'wiki/x.md'), '# X\n\nA page.\n');
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: capture sources/a.md']);
    await brains.add(
      BrainSchema.parse({
        id,
        name,
        connectionId: connection.id,
        project: 'Webshop',
        path: dir,
        createdAt: '2026-11-01T09:00:00.000Z',
        templatesVersion: 7,
      }),
    );
    return dir;
  };
  return { deps, brains, userData, jobs, steps, read, addBrain, connection };
}
export type Machine = Awaited<ReturnType<typeof machineIn>>;

/** Every file under `dir`, with `/` between folders, sorted; [] when there is no such folder. */
export async function filesUnder(dir: string): Promise<string[]> {
  const all = await fs
    .readdir(dir, { recursive: true, withFileTypes: true })
    .catch(() => []);
  return all
    .filter((e) => e.isFile())
    .map((e) =>
      path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/'),
    )
    .sort();
}
