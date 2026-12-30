import { LIVE, type LiveChange, type LiveWho } from '../../shared/liveView';
import { tick } from '../async';
import type { GitClient } from '../services/GitClient';
import { lineMarks, linesOf } from './marks';

type Git = Pick<GitClient, 'run'>;

/** How much text is taken in before main does something else. */
const BATCH = 2_000_000;
/** Pictures, fonts, archives and what a tool wrote: nothing somebody would read. */
const NOT_READ =
  /\.(?:png|jpe?g|gif|webp|avif|ico|icns|bmp|svg|pdf|woff2?|ttf|otf|eot|zip|gz|tgz|7z|jar|dll|exe|so|dylib|node|wasm|mp[34]|mov|webm|wav|snap|map|lock|docx?|xlsx?|pptx?|psd|glb|bin|db|sqlite)$|\.min\.(?:js|css)$|(?:^|\/)(?:package-lock|packages\.lock|npm-shrinkwrap)\.json$|(?:^|\/)pnpm-lock\.yaml$/i;

export type Code = {
  files: [path: string, lines: number][];
  marks: Uint8Array;
  /** Files that are text but did not fit. */
  left: number;
  /** Git's name for the text of each of `files`. */
  ids: string[];
  /** Something was left out for want of room: with more or less of it the answer is another. */
  isFull: boolean;
  /** Every text that was looked at, by git's name for it: its marks, or how many lines it has when it is left out. */
  seen: Map<string, Uint8Array | number>;
};

/** What `git cat-file --batch` said of these, in their order; null for one that is not there. */
async function blobsOf(
  git: Git,
  repo: string,
  ids: readonly string[],
): Promise<(Buffer | null)[]> {
  const bytes = Buffer.from(
    await git.run(repo, ['cat-file', '--batch'], {
      input: ids.map((id) => `${id}\n`).join(''),
      encoding: 'latin1',
    }),
    'latin1',
  );
  let at = 0;
  return ids.map(() => {
    const end = bytes.indexOf(10, at);
    const size = / blob (\d+)$/.exec(bytes.toString('latin1', at, end))?.[1];
    at = end + 1;
    if (size === undefined) return null;
    const text = bytes.subarray(at, at + Number(size));
    at += Number(size) + 1;
    return text;
  });
}

/** How long a text waits for others that are asked at the same moment. */
const TOGETHER_MS = 5;

/** The lines of a text by git's name for it. Those asked at once are read by one git: each costs a start of it. */
export function textReader(git: Git) {
  type Ask = {
    id: string;
    done: (l: string[]) => void;
    failed: (e: unknown) => void;
  };
  const waiting = new Map<string, Ask[]>();
  const read = async (repo: string) => {
    const asks = waiting.get(repo)!;
    waiting.delete(repo);
    try {
      const texts = await blobsOf(
        git,
        repo,
        asks.map((a) => a.id),
      );
      asks.forEach((a, i) => {
        const text = texts[i];
        if (text) a.done(linesOf(text.toString('utf8')));
        else a.failed(new Error('This text is not there any more.'));
      });
    } catch (e) {
      for (const a of asks) a.failed(e);
    }
  };
  return (repo: string, id: string) =>
    new Promise<string[]>((done, failed) => {
      const asks = waiting.get(repo);
      if (asks) return void asks.push({ id, done, failed });
      waiting.set(repo, [{ id, done, failed }]);
      setTimeout(() => void read(repo), TOGETHER_MS);
    });
}

/**
 * The text files of a commit with their lines as marks, at most `room` of each. `known`: `Code.seen` of an earlier
 * commit; a text that is in it is not read again.
 */
export async function readCode(
  git: Git,
  repo: string,
  commit: string,
  room: { files: number; lines: number } = LIVE,
  known: Code['seen'] = new Map(),
): Promise<Code> {
  const listed = (
    await git.run(repo, ['ls-tree', '-r', '-l', '-z', commit])
  ).split('\0');
  const all: { id: string; size: number; path: string }[] = [];
  let left = 0;
  for (const entry of listed) {
    const tab = entry.indexOf('\t');
    if (tab < 0 || !entry.startsWith('100')) continue;
    const [, , id, size] = entry.slice(0, tab).split(/ +/);
    const path = entry.slice(tab + 1);
    if (NOT_READ.test(path) || size === '0') continue;
    if (Number(size) > LIVE.fileBytes) left++;
    else all.push({ id: id!, size: Number(size), path });
  }
  const files: Code['files'] = [];
  const ids: string[] = [];
  const seen: Code['seen'] = new Map();
  let isFull = false;
  let lines = 0;
  /** A file did not fit in what was left. */
  let isTight = false;
  for (let i = 0; i < all.length;) {
    // Full: the rest is only counted. A few lines of room are not worth reading it all for.
    if (
      files.length >= room.files ||
      lines >= room.lines ||
      (isTight && room.lines - lines < LIVE.lines / 50)
    ) {
      left += all.length - i;
      isFull = true;
      break;
    }
    const batch: typeof all = [];
    for (let size = 0; i < all.length && size < BATCH; i++) {
      batch.push(all[i]!);
      size += all[i]!.size;
    }
    const fresh = batch.filter((f) => {
      const was = known.get(f.id);
      if (was !== undefined) seen.set(f.id, was);
      return was === undefined;
    });
    if (fresh.length > 0) {
      const texts = await blobsOf(
        git,
        repo,
        fresh.map((f) => f.id),
      );
      fresh.forEach((f, k) => {
        const text = texts[k];
        if (!text) throw new Error('Git does not have all of this commit.');
        const own = text.subarray(0, 8000).includes(0)
          ? []
          : linesOf(text.toString('utf8'));
        const isShown = own.length > 0 && own.length <= LIVE.fileLines;
        seen.set(f.id, isShown ? lineMarks(own) : own.length);
      });
      await tick();
    }
    for (const f of batch) {
      const own = seen.get(f.id)!;
      if (own === 0) continue;
      if (typeof own === 'number') {
        left++;
        continue;
      }
      const count = own.length / 4;
      if (files.length >= room.files || lines + count > room.lines) {
        left++;
        isTight = isFull = true;
        // Of its own, or it would hold on to all marks of an earlier commit.
        seen.set(f.id, own.slice());
        continue;
      }
      files.push([f.path, count]);
      ids.push(f.id);
      lines += count;
    }
  }
  const marks = new Uint8Array(lines * 4);
  let to = 0;
  for (const id of ids) {
    const own = seen.get(id) as Uint8Array;
    marks.set(own, to);
    // From here on a part of the whole: the marks are not kept twice.
    seen.set(id, marks.subarray(to, to + own.length));
    to += own.length;
  }
  return { files, marks, left, ids, isFull, seen };
}

const BOT_NAME = /\[bot\]|\b(?:dependabot|renovate|github-actions)\b/i;
export const isBotName = (name: string): boolean => BOT_NAME.test(name);

/** The pull request a change's title names, as GitHub (`… (#12)`, `Merge pull request #12`) and Azure DevOps write it. */
export const pullIn = (title: string): number | null => {
  const n =
    /\(#(\d+)\)$/.exec(title)?.[1] ??
    /^Merge(?:d PR| pull request #) ?(\d+)/.exec(title)?.[1];
  return n ? Number(n) : null;
};

/** What came on the branch since `since` (seconds), oldest first: one per merge or push. */
export async function readChanges(
  git: Git,
  repo: string,
  commit: string,
  o: { since: number; filesSince: number; files: Code['files'] },
): Promise<LiveChange[]> {
  const me = (
    await git
      .run(repo, ['config', '--get', 'user.email'], { expected: ['no'] })
      .catch(() => '')
  )
    .trim()
    .toLowerCase();
  const place = new Map(o.files.map(([path], i) => [path, i]));
  const log = async (since: number, names: boolean) =>
    (
      await git.run(repo, [
        'log',
        '--first-parent',
        `--since=${since}`,
        ...(names
          ? ['--diff-merges=first-parent', '--name-only', '--no-renames', '-z']
          : ['-z']),
        '--format=%x01%h%x02%ct%x02%an%x02%ae%x02%s%x02',
        commit,
        '--',
      ])
    )
      .split('\x01')
      .slice(1);
  const recent = new Map<string, number[]>();
  for (const c of await log(o.filesSince, true)) {
    const [id, , , , , names = ''] = c.split('\x02');
    recent.set(
      id!,
      names.split('\0').flatMap((n) => place.get(n.replace(/^\n/, '')) ?? []),
    );
  }
  return (
    (await log(o.since, false))
      .map((c): LiveChange => {
        const [id = '', at = '', name = '', mail = '', title = ''] =
          c.split('\x02');
        const who: LiveWho =
          isBotName(name) || isBotName(mail)
            ? 'bots'
            : me !== '' && mail.toLowerCase() === me
              ? 'you'
              : 'colleagues';
        return {
          id,
          at: Number(at),
          who,
          title,
          pull: pullIn(title),
          files: recent.get(id) ?? [],
        };
      })
      // Git gives the newest first; of the same second, that order counts.
      .toReversed()
      .toSorted((a, b) => a.at - b.at)
  );
}

/** The tags since `since`, or the newest one, oldest first. */
export async function readTags(
  git: Git,
  repo: string,
  since: number,
): Promise<{ name: string; at: number }[]> {
  const all = (
    await git.run(repo, [
      'for-each-ref',
      '--sort=-creatordate',
      '--count=200',
      '--format=%(creatordate:unix) %(refname:short)',
      'refs/tags',
    ])
  )
    .split('\n')
    .flatMap((l) => {
      const at = l.indexOf(' ');
      const time = Number(l.slice(0, at));
      return at > 0 && time > 0 ? [{ name: l.slice(at + 1), at: time }] : [];
    });
  const recent = all.filter((t) => t.at >= since);
  return (recent.length > 0 ? recent : all.slice(0, 1)).toReversed();
}
