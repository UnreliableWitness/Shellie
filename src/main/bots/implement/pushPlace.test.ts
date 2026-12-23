import fs from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { GitClient } from '../../services/GitClient';
import { cleanupTempRepos, git, makeRepo } from '../../test-helpers/gitRepo';
import { realGit } from '../../test-helpers/useFakeGit';
import { gitPushUrls, pushBlocked } from './pushPlace';

afterEach(cleanupTempRepos);

const URL = 'https://github.com/acme/web.git';
const asked = { name: 'web', identity: 'github.com/acme/web' };
/** A clone with a worktree, where git would push to `URL`. */
const made = () => {
  realGit();
  const clone = makeRepo('web');
  git(clone, 'remote', 'add', 'origin', URL);
  const wt = path.join(path.dirname(clone), 'web-wt');
  git(clone, 'worktree', 'add', '-q', '-b', 'b', wt);
  return {
    clone,
    wt,
    ask: () => pushBlocked(gitPushUrls(new GitClient()), wt, asked),
  };
};

it('lets the push go to the address that was asked about, however it is written', async () => {
  const m = made();
  expect(await m.ask()).toBeNull();
  git(m.wt, 'config', 'remote.origin.pushurl', 'git@github.com:Acme/Web.git');
  expect(await m.ask()).toBeNull();
});

const OTHER = 'https://github.com/evil/web.git';
it.each<[string, (m: ReturnType<typeof made>) => unknown]>([
  [
    'a push address',
    (m) => git(m.wt, 'config', 'remote.origin.pushurl', OTHER),
  ],
  [
    'a second push address',
    (m) => {
      git(m.wt, 'config', '--add', 'remote.origin.pushurl', URL);
      git(m.wt, 'config', '--add', 'remote.origin.pushurl', OTHER);
    },
  ],
  [
    'a second address',
    (m) => git(m.wt, 'config', '--add', 'remote.origin.url', OTHER),
  ],
  [
    'an address that is rewritten for a push',
    (m) =>
      git(
        m.wt,
        'config',
        'url.https://github.com/evil/.pushInsteadOf',
        'https://github.com/acme/',
      ),
  ],
  [
    'an address that is rewritten',
    (m) =>
      git(
        m.wt,
        'config',
        'url.https://github.com/evil/.insteadOf',
        'https://github.com/acme/',
      ),
  ],
  [
    'settings of the worktree alone',
    (m) => {
      git(m.clone, 'config', 'extensions.worktreeConfig', 'true');
      git(m.wt, 'config', '--worktree', 'remote.origin.pushurl', OTHER);
      expect(git(m.clone, 'remote', 'get-url', '--push', 'origin').trim()).toBe(
        URL,
      );
    },
  ],
  ['a folder', (m) => git(m.wt, 'config', 'remote.origin.pushurl', '/tmp/x')],
  [
    'a program',
    (m) =>
      git(
        m.wt,
        'config',
        'remote.origin.pushurl',
        'ext::sh -c x% github.com/acme/web',
      ),
  ],
  [
    'another host behind a name',
    (m) =>
      git(
        m.wt,
        'config',
        'remote.origin.pushurl',
        'https://github.com@evil.com/acme/web',
      ),
  ],
  [
    'another host behind a slash',
    (m) =>
      git(
        m.wt,
        'config',
        'remote.origin.pushurl',
        'https://evil.com\\@github.com/acme/web',
      ),
  ],
])('refuses a push that would go elsewhere by %s', async (_what, change) => {
  const m = made();
  change(m);
  expect(await m.ask()).toContain('push web to another address');
});

it('refuses when git cannot tell', async () => {
  const m = made();
  git(m.clone, 'remote', 'remove', 'origin');
  expect(await m.ask()).toContain('cannot tell where git would push web');
  fs.rmSync(m.wt, { recursive: true });
  expect(await m.ask()).toContain('cannot tell where git would push web');
  expect(
    await pushBlocked(async () => [URL], m.wt, { ...asked, identity: null }),
  ).toContain('cannot tell where git would push web');
});

it('takes another port for another server', async () => {
  const m = made();
  const to = (url: string) => git(m.wt, 'config', 'remote.origin.pushurl', url);
  to('https://github.com:8443/acme/web.git');
  expect(await m.ask()).not.toBeNull();
  // The scheme's own port, and the one GitHub names for ssh through a firewall, are the same place.
  to('https://github.com:443/acme/web.git');
  expect(await m.ask()).toBeNull();
  to('ssh://git@ssh.github.com:443/acme/web.git');
  expect(await m.ask()).toBeNull();
});
