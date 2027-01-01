import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { git } from '../test-helpers/gitRepo';
import { rulePaths } from './claudeOutput';
import { isPlace } from './claudeUnattended';
import {
  claudePlaces,
  closedPlaces,
  copiesIn,
  denyRules,
  isShut,
  laidFrom,
  noteCopy,
  noteDataFolder,
  rests,
} from './closedPlaces';
import { judge } from './folderRules';

let home: string;
let config: string;
beforeEach(() => {
  home = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-places-')),
  );
  config = path.join(home, '.claude');
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('CLAUDE_CONFIG_DIR', config);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10 });
});
const folder = (...names: string[]) => {
  const dir = path.join(home, ...names);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const closes = (dir: string, ...deny: string[]) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'settings.json'),
    JSON.stringify({ permissions: { deny } }),
  );
};
const person = (...deny: string[]) => closes(config, ...deny);
/** A repository with a worktree that Shellie made. */
const worktree = (repo: string, tree: string) => {
  git(folder(repo), 'init', '-q', '-b', 'main');
  git(path.join(home, repo), 'config', 'user.email', 'test@example.com');
  git(path.join(home, repo), 'config', 'user.name', 'Shellie tests');
  git(path.join(home, repo), 'commit', '-q', '--allow-empty', '-m', 'a');
  git(path.join(home, repo), 'worktree', 'add', '-q', path.join(home, tree));
  return path.join(home, tree);
};
/** Of these files those that may not be read. */
const closedOf = async (
  base: string,
  files: string[],
  theirs: string[] = [],
) => {
  const closed = closedPlaces(await claudePlaces([base], theirs));
  const shut: string[] = [];
  for (const f of files)
    if (!(await judge({ base, read: [base], write: [], closed }, 'read', f)).ok)
      shut.push(f);
  return shut;
};

it.each([
  ['Edit', false],
  ['Read()', false],
  ['Edit(*)', false],
  ['Edit(**)', false],
  ['Read(./**)', false],
  ['Read(/**)', false],
  ['Read(//**)', false],
  ['Edit(**/*)', false],
  ['Bash(git push:*)', false],
  ['Edit(*.json)', true],
  ['Read(.env)', true],
  ['Read(~/**)', true],
  ['Edit(docs/**)', true],
])('%s closes a place: %s', (rule, is) => {
  expect(isPlace(rule)).toBe(is);
});

describe.each([
  ['macOS', ['Library', 'Application Support', 'Shellie']],
  ['Windows', ['AppData', 'Roaming', 'Shellie']],
])('in the data folder of Shellie on %s', (_, data) => {
  const files = ['a.md', '.env', 'x/.env', 'x/secrets/k', 'x/notes/k'];
  const top = data[0];

  it('a folder made for a run is not closed by a rule for one above it', async () => {
    const work = folder(...data, 'bots', 'c1', 'triage', 'work');
    for (const rule of [
      `Read(~/${top}/**)`,
      `Read(~/${top})`,
      `Read(~/${top}/*)`,
      'Read(~/**)',
      `Read(/${rulePaths(home)[0]!.slice(1)}/${data.join('/')}/**)`,
    ]) {
      person(rule);
      expect(await closedOf(work, files), rule).toEqual([]);
    }
  });

  it('and is closed by names and patterns in it', async () => {
    const work = folder(...data, 'bots', 'c1', 'triage', 'work');
    person(`Read(~/${top}/**)`, 'Read(**/.env)', 'Read(**/secrets/**)');
    const shut = ['.env', 'x/.env', 'x/secrets/k'];
    expect(await closedOf(work, files)).toEqual(shut);
    // Also when they start above it.
    person('Read(~/**/.env)', `Read(~/${top}/**/secrets/**)`);
    expect(await closedOf(work, files)).toEqual(shut);
  });

  it('and by a name that one of the folders above it has too', async () => {
    const work = folder(...data, 'bots', 'c1', 'triage', 'work');
    for (const name of [top!, 'bots', 'Shellie'])
      for (const end of ['', '/**']) {
        person(`Read(~/**/${name}${end})`);
        expect(
          await closedOf(work, [`repos/game/${name}/a`, 'repos/game/a']),
          `${name}${end}`,
        ).toEqual([`repos/game/${name}/a`]);
      }
  });

  it('a worktree is closed by the rules for its repository', async () => {
    const tree = worktree('src/shop', [...data, 'tree'].join('/'));
    person('Read(~/src/shop/x/secrets/**)', `Read(~/${top}/**)`);
    expect(await closedOf(tree, files)).toEqual(['x/secrets/k']);
    for (const rule of ['Read(~/src/**)', 'Read(~/src/shop)']) {
      person(rule);
      expect(isShut(await claudePlaces([tree]), tree, 'read'), rule).toBe(true);
      expect(await closedOf(tree, files)).toEqual(files);
    }
  });

  it('a laid copy of a brain is closed by what the brain and its rules say', async () => {
    const brain = folder('team', 'brain');
    const work = folder(...data, 'bots', 'c1', 'triage', 'work');
    const copy = folder(...data, 'bots', 'c1', 'triage', 'work', 'brain');
    noteCopy(copy, brain);
    expect(await copiesIn(work)).toEqual([copy]);
    closes(path.join(brain, '.claude'), 'Read(/x/secrets/**)');
    person('Read(~/team/brain/x/notes/**)', 'Read(.env)');
    expect(await closedOf(copy, files)).toEqual(files.slice(1));
  });
});

describe.each([
  ['macOS', ['Library', 'Application Support', 'Shellie']],
  ['Windows', ['AppData', 'Roaming', 'Shellie']],
])('a brain in the data folder of Shellie on %s', (_, data) => {
  const root = () => `~/${data.join('/')}`;
  /** Whether the copy a bot has is closed whole, and whether the brain itself is to a run that reads it there. */
  const shut = async (at: string[], rule: string) => {
    noteDataFolder(folder(...data));
    const brain = folder(...at);
    const copy = folder(...data, 'bots', 'c1', 'work', 'brain');
    noteCopy(copy, brain);
    person(rule);
    return [
      isShut(await claudePlaces([copy]), copy, 'write'),
      isShut(await claudePlaces([], [brain]), brain, 'write'),
    ];
  };

  it('is not closed by a rule for a folder above that', async () => {
    for (const rule of [
      `Read(~/${data[0]}/**)`,
      `Edit(~/${data[0]}/**)`,
      'Read(~/**)',
    ]) {
      expect(await shut([...data, 'brains', 'b1'], rule), rule).toEqual([
        false,
        false,
      ]);
      // One that the person placed elsewhere is.
      expect(await shut([data[0]!, 'b1'], rule), rule).toEqual([true, true]);
    }
  });

  it('is closed by a rule for the data folder or something in it', async () => {
    for (const rule of [
      `Read(${root()})`,
      `Read(${root()}/**)`,
      'Read(~/**/Shellie/**)',
      'Edit(~/**/Shellie)',
      `Read(~/*/*/${data[2]}/**)`.replace(
        /\*\/\*/,
        data
          .slice(0, 2)
          .map((n) => `${n[0]}*`)
          .join('/'),
      ),
      `Read(${root()}/brains/**)`,
      `Edit(${root()}/brains/b1/**)`,
    ])
      expect(await shut([...data, 'brains', 'b1'], rule), rule).toEqual([
        true,
        true,
      ]);
  });
});

it('finds each way a pattern can lead', () => {
  /** The same said plainly, which takes too long for a rule with many marks. */
  const plain = (names: string[], way: string[]): string[][] => {
    const [name, ...others] = names;
    const [next, ...further] = way;
    if (next === undefined)
      return name === '**' ? [names, ...plain(others, way)] : [names];
    if (name === undefined) return [[]];
    if (name === '**') return [...plain(others, way), ...plain(names, further)];
    return name === '*' || name === next ? plain(others, further) : [];
  };
  const said = (all: string[][]) =>
    [...new Set(all.map((n) => n.join('/')))].sort();
  // The same numbers each time.
  let seed = 1;
  const pick = (from: string[]) => {
    seed = (seed * 48271) % 2147483647;
    return from[seed % from.length]!;
  };
  const some = (from: string[], most: number) =>
    Array.from({ length: Number(pick([...'0123456'])) % (most + 1) }, () =>
      pick(from),
    );
  for (let i = 0; i < 5000; i++) {
    const names = some(['**', '**', '*', 'a', 'b'], 6);
    const way = some(['a', 'b', 'c'], 5);
    expect(
      said(rests(names, way)),
      `${names.join('/')} in ${way.join('/')}`,
    ).toEqual(said(plain(names, way)));
  }
});

it('reads a rule with many marks at once', async () => {
  const work = folder('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'work');
  const began = performance.now();
  for (const names of [
    Array(30).fill('**'),
    Array(30).fill('**/*'),
    Array(30).fill('*/**'),
    Array(30).fill('**/?*'),
    Array(2000).fill('a'),
  ])
    for (const end of ['x', '**']) {
      person(`Read(//${[...names, end].join('/')})`);
      await claudePlaces([work]);
    }
  for (const long of ['['.repeat(1e5), `{${','.repeat(1e5)}`]) {
    person(`Read(${long})`);
    closedPlaces(await claudePlaces([work]));
  }
  expect(performance.now() - began).toBeLessThan(2000);
  person(`Read(//${Array(30).fill('**').join('/')}/x)`);
  expect(await closedOf(work, ['x', 'a/x', 'a'])).toEqual(['x', 'a/x']);
});

it('knows the first of a copy of a copy', () => {
  noteCopy(path.join(home, 'then'), path.join(home, 'brain'));
  noteCopy(path.join(home, 'work'), path.join(home, 'then'));
  expect(laidFrom(path.join(home, 'work'))).toBe(path.join(home, 'brain'));
});

it('a folder of the person’s own is closed by a rule for one above it', async () => {
  const brain = folder('team', 'brain');
  person('Read(~/team/**)');
  const places = await claudePlaces([], [brain]);
  expect(isShut(places, brain, 'read')).toBe(true);
  expect(denyRules(places)).toContain(`Read(${rulePaths(brain)[0]}/**)`);
});

it('goes by where a link in a rule leads', async () => {
  const work = folder('data', 'work');
  fs.symlinkSync(path.join(home, 'data'), path.join(home, 'l'), 'junction');
  person('Read(~/l/work/hr/**)');
  expect(await closedOf(work, ['hr/a', 'a'])).toEqual(['hr/a']);
});

it('gives Claude Code rules with whole paths, and closes what may not be read for writing too', async () => {
  const work = folder('work');
  closes(path.join(work, '.claude'), 'Read(/a/[bc].md)', 'Write(k/**)', 'Edit');
  const at = rulePaths(work)[0];
  const rules = denyRules(await claudePlaces([work]));
  for (const r of [`Read(${at}/a/[bc].md)`, `Edit(${at}/a/[bc].md)`])
    expect(rules).toContain(r);
  expect(rules).toContain(`Edit(${at}/k/**)`);
  expect(rules.filter((r) => r.startsWith('Read('))).toHaveLength(
    rulePaths(work).length,
  );
});
