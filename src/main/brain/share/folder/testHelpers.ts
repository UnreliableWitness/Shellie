/** For the tests of the folder way: real brains that share one plain folder. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { GitClient } from '../../../services/GitClient';
import type { FolderBrain } from './changeFiles';
import { joinFolder, startFolder } from './exchange';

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
