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
};

/** The text files of a commit with their lines as marks, at most `room` of each. */
export async function readCode(
  git: Git,
  repo: string,
  commit: string,
  room: { files: number; lines: number } = LIVE,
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
  const parts: Uint8Array[] = [];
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
      break;
    }
    const batch: typeof all = [];
    for (let size = 0; i < all.length && size < BATCH; i++) {
      batch.push(all[i]!);
      size += all[i]!.size;
    }
    const bytes = Buffer.from(
      await git.run(repo, ['cat-file', '--batch'], {
        input: batch.map((f) => `${f.id}\n`).join(''),
        encoding: 'latin1',
      }),
      'latin1',
    );
    let at = 0;
    for (const f of batch) {
      at = bytes.indexOf(10, at) + 1;
      const text = bytes.subarray(at, at + f.size);
      at += f.size + 1;
      if (text.subarray(0, 8000).includes(0)) continue;
      const own = linesOf(text.toString('utf8'));
      if (own.length === 0) continue;
      if (
        own.length > LIVE.fileLines ||
        files.length >= room.files ||
        lines + own.length > room.lines
      ) {
        left++;
        isTight ||= own.length <= LIVE.fileLines;
        continue;
      }
      files.push([f.path, own.length]);
      parts.push(lineMarks(own));
      lines += own.length;
    }
    await tick();
  }
  const marks = new Uint8Array(lines * 4);
  let to = 0;
  for (const p of parts) {
    marks.set(p, to);
    to += p.length;
  }
  return { files, marks, left };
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
