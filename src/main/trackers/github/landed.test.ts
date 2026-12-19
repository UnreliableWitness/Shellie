import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { landedOnto, type LandedCommit, type LandedPull } from './landed';

afterEach(cleanupTempRepos);

/** Real commits, in the shape GitHub's GraphQL gives them (seen on public repositories, 2026-12-19). */
describe('where a merged pull request began', () => {
  let repo: string;
  /** The target's tip right before the merge. */
  let onto: string;
  let own: string[];

  const rev = (r: string) => git(repo, 'rev-parse', r).trim();
  const read = (oid: string, viaWeb = false): LandedCommit => {
    const [authoredDate, committedDate, email, parents, message] = git(
      repo,
      'log',
      '-1',
      '--format=%aI%x00%cI%x00%ae%x00%P%x00%B',
      oid,
    ).split('\0');
    const nodes = parents.split(' ').map((p) => ({ oid: p }));
    return {
      oid,
      message,
      authoredDate,
      committedDate,
      committedViaWeb: viaWeb,
      author: { email },
      parents: { totalCount: nodes.length, nodes },
    };
  };
  const pull = (viaWeb = false, total = own.length): LandedPull => ({
    commits: {
      totalCount: total,
      nodes: own.map((oid) => ({ commit: read(oid) })),
    },
    mergeCommit: {
      ...read(rev('main'), viaWeb),
      history: {
        nodes: git(repo, 'rev-list', 'main')
          .trim()
          .split('\n')
          // The first commit of all has no parent and is in no test's reach.
          .slice(0, -1)
          .map((oid) => read(oid)),
      },
    },
  });
  const commitAt = (name: string, date: string) => {
    commitFile(repo, name, `${name}\n`);
    git(repo, 'commit', '-q', '--amend', '--no-edit', '--date', date);
    return rev('HEAD');
  };

  beforeEach(() => {
    repo = makeRepo('landed');
    commitFile(repo, 'start.txt', 'x\n');
    git(repo, 'checkout', '-q', '-b', 'feature');
    own = [
      commitAt('a.txt', '2026-12-01T10:00:00Z'),
      commitAt('b.txt', '2026-12-01T11:00:00Z'),
    ];
    git(repo, 'checkout', '-q', 'main');
    commitFile(repo, 'other.txt', 'y\n');
    onto = rev('HEAD');
  });

  it('a rebase: the commit before the first copy', () => {
    git(repo, 'cherry-pick', ...own);
    expect(landedOnto(pull())).toEqual({ onto, unsure: false });
  });

  it('a rebase that could not all be followed is not certain', () => {
    git(repo, 'cherry-pick', own[1]);
    expect(landedOnto(pull())).toEqual({ onto, unsure: true });
    // More commits than GitHub names in one answer.
    git(repo, 'reset', '-q', '--hard', onto);
    git(repo, 'cherry-pick', ...own);
    expect(landedOnto(pull(false, 130))).toEqual({ onto, unsure: true });
  });

  it('copies an earlier merge left are not this one’s', () => {
    // A pull request stacked on another that was rebased before it: it still names the other's commit.
    git(repo, 'cherry-pick', ...own);
    const p = pull();
    const [tip, first] = p.mergeCommit!.history.nodes;
    first.committedDate = new Date(
      Date.parse(tip.committedDate) - 60 * 60_000,
    ).toISOString();
    expect(landedOnto(p)).toEqual({ onto: first.oid, unsure: true });
  });

  it('a rebase leaves out the merges the pull request had', () => {
    git(repo, 'checkout', '-q', 'feature');
    git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge main', 'main');
    own.push(rev('HEAD'));
    git(repo, 'checkout', '-q', 'main');
    git(repo, 'cherry-pick', own[0], own[1]);
    expect(landedOnto(pull())).toEqual({ onto, unsure: false });
  });

  it('a merge commit and a squash: their first parent', () => {
    git(repo, 'merge', '-q', '--no-ff', '-m', 'Merge #3', 'feature');
    expect(landedOnto(pull(true))).toEqual({ onto: null, unsure: false });
    git(repo, 'reset', '-q', '--hard', onto);
    git(repo, 'merge', '-q', '--squash', 'feature');
    const date = '2026-12-02T10:00:00Z';
    git(repo, 'commit', '-q', '-m', 'Both (#3)', '--date', date);
    const squash = pull(true);
    squash.mergeCommit!.committedDate = squash.mergeCommit!.authoredDate;
    expect(landedOnto(squash)).toEqual({ onto: null, unsure: false });
    // The same commit pushed by hand: there may have been others before it.
    squash.mergeCommit!.committedViaWeb = false;
    expect(landedOnto(squash)).toEqual({ onto: null, unsure: true });
  });

  it('GitHub naming no merge commit is not certain', () => {
    expect(landedOnto({ ...pull(), mergeCommit: null }).unsure).toBe(true);
  });
});
