import { describe, expect, it } from 'vitest';
import { BrainSchema, BrainSharingSchema } from './brain';
import {
  alreadyHaveBrain,
  alreadyShared,
  homeLabel,
  isFolderHome,
  isGithubUrl,
  isJoinLink,
  isKeeper,
  joinLink,
  linkOf,
  OriginSchema,
  parseJoinLink,
  parseRepoJoin,
  parseRepoUrl,
  repoHomeOf,
  repoJoinLink,
  sharedOnGithub,
  teamsStatus,
  hostKind,
} from './brainShare';

describe('join link', () => {
  it('round-trips an organization url with spaces and ampersands', () => {
    const o = {
      organizationUrl: 'https://dev.azure.com/my org&co',
      project: 'A & B project',
      repositoryId: 'abc-123',
    };
    const link = joinLink(o);
    expect(link.startsWith('shellie://join?')).toBe(true);
    expect(parseJoinLink(link)).toEqual(o);
  });
  it('rejects anything else', () => {
    expect(parseJoinLink('https://x')).toBeNull();
    expect(parseJoinLink('shellie://join?org=http://evil')).toBeNull();
    expect(
      parseJoinLink('shellie://join?org=http%3A%2F%2Fevil&project=p&repo=r'),
    ).toBeNull();
    expect(parseJoinLink('not a url')).toBeNull();
  });
  it('accepts only an Azure DevOps organization', () => {
    const link = (organizationUrl: string) =>
      parseJoinLink(
        joinLink({ organizationUrl, project: 'p', repositoryId: 'r' }),
      );
    expect(link('https://evil.example/x')).toBeNull();
    expect(link('https://dev.azure.com.evil.example/x')).toBeNull();
    expect(link('https://dev.azure.com/')).toBeNull();
    expect(link('https://user:pw@dev.azure.com/x')).toBeNull();
    expect(link('https://dev.azure.com/contoso')).not.toBeNull();
    expect(link('https://contoso.visualstudio.com')).not.toBeNull();
  });
});

describe('the join link of a shared brain', () => {
  const sharing = (
    home: 'customer' | 'company' | 'repo' | 'folder',
    homeOrganizationUrl: string,
    remoteUrl: string,
  ) =>
    BrainSharingSchema.parse({
      home,
      remoteUrl,
      repositoryId: 'r1',
      homeOrganizationUrl,
      homeProject: 'Webshop',
      joinedAt: '2026-12-22T09:00:00.000Z',
      lastPullAt: null,
      lastPushAt: null,
      status: 'ok',
      heldFile: null,
    });
  const ado = 'https://dev.azure.com/acme';
  const github = 'https://github.com/acme';
  const address = 'https://github.com/acme/brain.git';
  const byId = joinLink({
    organizationUrl: ado,
    project: 'Webshop',
    repositoryId: 'r1',
  });

  it.each([
    ['customer', ado, byId, false],
    ['customer', github, repoJoinLink(address), true],
    ['company', ado, byId, false],
    ['repo', github, repoJoinLink(address), false],
    ['folder', '', null, false],
  ] as const)('of a %s home at %s', (home, at, link, onGithub) => {
    const s = sharing(home, at, address);
    expect(linkOf(s)).toBe(link);
    expect(sharedOnGithub(s)).toBe(onGithub);
  });
});

describe('hostKind', () => {
  it.each([
    ['https://dev.azure.com/contoso/Shop/_git/brain', 'azure'],
    // The address Azure DevOps itself hands out carries the organization as a user.
    ['https://contoso@dev.azure.com/contoso/Shop/_git/brain', 'azure'],
    ['git@ssh.dev.azure.com:v3/contoso/Shop/brain', 'azure'],
    ['https://contoso.visualstudio.com/Shop/_git/brain', 'azure'],
    ['contoso@vs-ssh.visualstudio.com:v3/contoso/Shop/brain', 'azure'],
    ['https://github.com/acme/brain.git', 'github'],
    [' https://GitHub.com/acme/brain ', 'github'],
    ['git@github.com:acme/brain.git', 'github'],
    ['ssh://git@ssh.github.com:443/acme/brain.git', 'github'],
    ['https://gitlab.com/acme/brain.git', 'other'],
    ['git@gitlab.com:acme/brain.git', 'other'],
    ['https://github.com.evil.example/acme/brain', 'other'],
    ['https://notdev.azure.com.example/o/p/_git/r', 'other'],
    ['/Users/anna/brains/bare.git', 'other'],
    ['C:\\brains\\bare.git', 'other'],
    ['', 'other'],
  ])('%s is %s', (url, kind) => {
    expect(hostKind(url)).toBe(kind);
  });
});

describe('isGithubUrl', () => {
  it('takes only https addresses of github.com itself', () => {
    expect(isGithubUrl('https://github.com/acme')).toBe(true);
    expect(isGithubUrl('HTTPS://GitHub.com/login/device')).toBe(true);
    expect(isGithubUrl('http://github.com/acme')).toBe(false);
    expect(isGithubUrl('https://github.com.evil.example/x')).toBe(false);
    expect(isGithubUrl('https://dev.azure.com/acme')).toBe(false);
  });
});

describe('OriginSchema', () => {
  const origin = {
    format: 1,
    organizationUrl: 'https://github.com/acme',
    project: 'Webshop',
    name: 'Acme',
    keeper: { installId: 'i1', name: 'Dries' },
    sharedAt: '2026-12-22T09:00:00.000Z',
  };

  it('keeps the board of a GitHub project, and reads a file without one', () => {
    expect(OriginSchema.parse({ ...origin, board: 3 }).board).toBe(3);
    expect(OriginSchema.parse(origin)).toEqual(origin);
  });

  it('drops a board it cannot use rather than the whole file', () => {
    expect(OriginSchema.parse({ ...origin, board: 'x' }).board).toBeUndefined();
  });
});

describe('BrainSchema.sharing', () => {
  it('is null on an old brain', () => {
    const b = BrainSchema.parse({
      id: 'b',
      name: 'B',
      connectionId: 'c',
      project: 'p',
      path: '/x',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(b.sharing).toBeNull();
  });
});

describe('isKeeper', () => {
  it('compares the keeper install id', () => {
    const origin = {
      format: 1 as const,
      organizationUrl: 'https://dev.azure.com/o',
      project: 'p',
      name: 'n',
      keeper: { installId: 'a', name: 'A' },
      sharedAt: '2026-01-01T00:00:00.000Z',
    };
    expect(isKeeper(origin, 'a')).toBe(true);
    expect(isKeeper(origin, 'b')).toBe(false);
  });
});

describe('a repo address', () => {
  it('reads https, ssh and scp-style addresses', () => {
    expect(parseRepoUrl(' https://github.com/acme/project-brain.git ')).toEqual(
      {
        remoteUrl: 'https://github.com/acme/project-brain.git',
        host: 'github.com',
        owner: 'acme',
        name: 'project-brain',
      },
    );
    expect(parseRepoUrl('git@github.com:acme/brain.git')).toMatchObject({
      host: 'github.com',
      owner: 'acme',
      name: 'brain',
    });
    expect(parseRepoUrl('ssh://git@gitlab.com/a/b/brain')).toMatchObject({
      host: 'gitlab.com',
      owner: 'a/b',
      name: 'brain',
    });
    expect(repoHomeOf(parseRepoUrl('https://github.com/acme/brain')!)).toEqual({
      organizationUrl: 'https://github.com/acme',
      project: 'brain',
    });
  });

  it('refuses anything else', () => {
    for (const bad of [
      '',
      'acme/brain',
      'http://github.com/acme/brain',
      'https://user:secret@github.com/acme/brain',
      'https://token@github.com/acme/brain',
      'https://github.com/acme',
      'https://github.com/acme/brain?x=1',
      '--upload-pack=evil',
      'ext::sh -c evil',
      'file:///tmp/repo',
      '/tmp/repo',
      'https://github.com/acme/brain and more',
    ])
      expect(parseRepoUrl(bad), bad).toBeNull();
  });

  it('round-trips through a join link, and is a join link only in its shellie form', () => {
    const url = 'https://github.com/acme/project-brain.git';
    const link = repoJoinLink(url);
    expect(parseRepoJoin(link)?.remoteUrl).toBe(url);
    expect(parseRepoJoin(url)?.remoteUrl).toBe(url);
    expect(parseRepoJoin('shellie://join?url=file%3A%2F%2F%2Ftmp')).toBeNull();
    expect(parseRepoJoin('shellie://other?url=x')).toBeNull();
    expect(isJoinLink(link)).toBe(true);
    expect(isJoinLink(url)).toBe(false);
    expect(parseJoinLink(link)).toBeNull();
    expect(
      isJoinLink(
        joinLink({
          organizationUrl: 'https://dev.azure.com/o',
          project: 'p',
          repositoryId: 'r',
        }),
      ),
    ).toBe(true);
  });
});

describe('a folder home', () => {
  const base = {
    home: 'folder' as const,
    remoteUrl: '',
    repositoryId: '',
    homeOrganizationUrl: 'https://dev.azure.com/acme',
    homeProject: 'Brains',
    joinedAt: '2026-12-18T09:00:00.000Z',
    lastPullAt: null,
    lastPushAt: null,
    status: 'ok' as const,
    heldFile: null,
  };
  it('parses with its folder facts and their defaults', () => {
    const s = BrainSharingSchema.parse({
      ...base,
      folder: { path: '/t/Shellie brain - X', id: 'b1', installDir: '/t/i' },
    });
    expect(s.folder).toEqual({
      path: '/t/Shellie brain - X',
      id: 'b1',
      installDir: '/t/i',
      waiting: [],
      dirtySince: null,
      dirtyFile: null,
      missing: 0,
      wholeError: null,
      failedSince: null,
      left: 0,
      synced: true,
    });
  });
  it.each(['noOneDrive', 'noFolder', 'newer'])('takes status %s', (status) => {
    expect(BrainSharingSchema.parse({ ...base, status }).status).toBe(status);
  });
  describe('what it says, and what helps', () => {
    // a Friday
    const now = new Date(2026, 11, 18, 14, 40);
    const at = (minutes: number) =>
      new Date(now.getTime() - minutes * 60_000).toISOString();
    const anna = { installId: 'a', name: 'Anna Peeters' };
    const says = (over: object, folder: object = {}) =>
      teamsStatus(
        BrainSharingSchema.parse({
          ...base,
          ...over,
          folder: { path: '/t/x', id: 'b1', installDir: 'i', ...folder },
        }),
        { now, people: [anna] },
      );
    const wait = { waiting: [{ from: 'anna-peeters', since: at(215) }] };
    const steps: [string, object, object, string, string | null, boolean][] = [
      [
        'newer',
        { status: 'newer' },
        {},
        "A colleague's Shellie is newer: update Shellie.",
        null,
        true,
      ],
      [
        'no folder',
        { status: 'noFolder' },
        {},
        "Can't find the Teams folder",
        'relink',
        true,
      ],
      [
        'held for a secret',
        { status: 'held', heldReason: 'secret', heldFile: 'sources/a.md' },
        {},
        'Held: possible secret in sources/a.md',
        null,
        true,
      ],
      [
        'held, not checked',
        { status: 'held', heldReason: 'unchecked' },
        {},
        "Held: the changes couldn't be checked for secrets",
        null,
        true,
      ],
      [
        'held for a scrub',
        { status: 'held', heldReason: 'scrub' },
        {},
        'Nothing is sent until you remove the secret again',
        'scrub',
        true,
      ],
      [
        'no OneDrive',
        { status: 'noOneDrive' },
        {},
        "OneDrive isn't running · changes will go when it does",
        'openOneDrive',
        true,
      ],
      [
        'missing',
        {},
        { missing: 1 },
        'Files are gone from the Teams folder',
        'fill',
        true,
      ],
      [
        'in the way',
        {},
        { dirtySince: at(16), dirtyFile: 'wiki/topics/pricing.md' },
        '"pricing" is in the way of a colleague\'s change · Shellie updates when it is saved',
        null,
        true,
      ],
      [
        'waiting',
        {},
        wait,
        'Waiting for a file from Anna Peeters, since 11:05',
        null,
        true,
      ],
      [
        'failed',
        { status: 'pending' },
        {},
        'Not in sync yet · trying again',
        null,
        true,
      ],
      [
        'sending',
        { status: 'pending', ahead: 2 },
        {},
        'Sending 2 changes',
        null,
        false,
      ],
      [
        'no full copy',
        {},
        { wholeError: 'ENOSPC: /t/x' },
        'Shared through Teams · a full copy could not be written',
        null,
        true,
      ],
      [
        'left',
        {},
        { left: 2 },
        '2 lost jobs were not run again',
        'dismissLeft',
        true,
      ],
      [
        'just sent',
        { lastPushAt: at(8) },
        {},
        'Sent to the Teams folder 14:32 · OneDrive uploads it from there',
        null,
        false,
      ],
      ['ok', {}, {}, 'Shared through Teams · up to date', null, false],
    ];
    it.each(steps)('%s', (_, over, folder, text, action, warn) => {
      expect(says(over, folder)).toMatchObject({ text, action, warn });
    });
    it('does not speak of OneDrive when it does not sync the folder', () => {
      expect(says({ lastPushAt: at(8) }, { synced: false })?.text).toBe(
        'Sent to the Teams folder 14:32',
      );
    });
    it('says the first that holds', () => {
      // each with everything that can hold together with it and comes later
      for (let i = 0; i < steps.length - 1; i++) {
        const later = steps.slice(i + 1);
        const over = Object.assign(
          {},
          ...later.map((s) => s[1]).reverse(),
          { status: 'ok', ahead: undefined },
          // a status of its own, or the one a later step needs
          later.some((s) => s[0] === 'sending') && !('status' in steps[i][1])
            ? { status: 'pending', ahead: 2 }
            : {},
          steps[i][1],
        );
        const folder = Object.assign(
          {},
          ...later.map((s) => s[2]).reverse(),
          steps[i][2],
        );
        expect(says(over, folder)?.text).toBe(steps[i][3]);
      }
    });
    it.each([
      ['just shared', { joinedAt: at(1), lastPushAt: at(1) }, {}, true],
      ['just joined', { joinedAt: at(1), lastPullAt: at(1) }, {}, true],
      [
        'it failed',
        { joinedAt: at(1), lastPushAt: at(1) },
        { failedSince: at(1) },
        false,
      ],
      [
        'it takes too long',
        { joinedAt: at(11), lastPushAt: at(11) },
        {},
        false,
      ],
      [
        'one got through before',
        { joinedAt: at(5), lastPushAt: at(1) },
        {},
        false,
      ],
    ])('the first sync is no trouble: %s', (_, over, folder, well) => {
      expect(says({ status: 'pending', ...over }, folder)).toMatchObject(
        well
          ? { text: 'First sync with the Teams folder…', warn: false }
          : { text: 'Not in sync yet · trying again', warn: true },
      );
    });
    it('an old reason on a brain that is not held is not said', () => {
      expect(says({ heldReason: 'scrub' })).toMatchObject({
        text: 'Shared through Teams · up to date',
        action: null,
      });
    });
    it('is not up to date with a change not sent, or a file that just got in the way', () => {
      expect(says({ ahead: 1 })?.text).toBe('Sending 1 change');
      expect(says({ lastPushAt: at(1) }, { dirtySince: at(14) })?.text).toBe(
        'Not in sync yet · trying again',
      );
      expect(says({}, { dirtySince: at(20) })?.text).toBe(
        "A file you changed is in the way of a colleague's change · Shellie updates when it is saved",
      );
    });
    it('names who is waited for, the oldest first', () => {
      const from = (...w: [string, string][]) =>
        says({}, { waiting: w.map(([name, since]) => ({ from: name, since })) })
          ?.text;
      const tuesday = new Date(2026, 11, 15, 11, 5).toISOString();
      expect(from(['bert', tuesday])).toBe(
        'Waiting for a file from Bert, since Tuesday 11:05',
      );
      expect(from(['bert', new Date(2026, 11, 1, 9).toISOString()])).toBe(
        'Waiting for a file from Bert, since 1 Dec',
      );
      expect(
        from(['bert', at(70)], ['anna-peeters', at(215)], ['jo', at(90)]),
      ).toBe('Waiting for files from Anna Peeters and 2 others, since 11:05');
      expect(from(['bert', at(70)], ['jo', at(90)])).toBe(
        'Waiting for files from Jo and 1 other, since 13:10',
      );
      // an install without a name
      expect(from(['shellie', at(215)])).toBe(
        'Waiting for a file from a colleague, since 11:05',
      );
    });
    it('one lost job, and what to do about it', () => {
      expect(says({}, { left: 1 })).toMatchObject({
        text: '1 lost job was not run again',
        more: 'What it wrote can be added again by hand.',
      });
      expect(says({}, { left: 2 })?.more).toBe(
        'What they wrote can be added again by hand.',
      );
    });
    it('just sent is said for 10 minutes', () => {
      expect(says({ lastPushAt: at(10) })?.text).toBe(
        'Shared through Teams · up to date',
      );
      expect(says({ lastPushAt: at(-5) })?.text).toBe(
        'Shared through Teams · up to date',
      );
    });
    it('a sync that failed is not sending, and says how many changes wait', () => {
      const failed = { failedSince: at(5) };
      for (const status of ['ok', 'pending'])
        expect(says({ status, ahead: 0 }, failed)).toMatchObject({
          text: 'Not in sync yet · trying again',
          warn: true,
        });
      expect(says({ status: 'pending', ahead: 3 }, failed)).toMatchObject({
        text: 'Not in sync yet · trying again · 3 changes waiting',
        warn: true,
      });
    });
    it('an archived brain is not synced, whatever it last was', () => {
      for (const over of [{}, { status: 'noFolder' }])
        expect(
          teamsStatus(BrainSharingSchema.parse({ ...base, ...over }), {
            now,
            archived: true,
          }),
        ).toEqual({ text: 'Archived · not synced', warn: false, action: null });
    });
    it('is nothing for a git home', () => {
      expect(
        teamsStatus(BrainSharingSchema.parse({ ...base, home: 'repo' }), {
          now,
        }),
      ).toBeNull();
    });
  });
  it('is told apart from the git homes', () => {
    const folder = BrainSharingSchema.parse(base);
    const repo = BrainSharingSchema.parse({ ...base, home: 'repo' });
    expect(isFolderHome(folder)).toBe(true);
    expect(isFolderHome(repo)).toBe(false);
    expect(isFolderHome(null)).toBe(false);
    expect(homeLabel(folder)).toBe('Teams');
    expect(homeLabel(repo)).toBe('acme');
  });
});

describe('alreadyShared', () => {
  it('names the project, and the way to join instead', () => {
    expect(alreadyShared('Webshop')).toBe(
      'This channel already has a brain for Webshop, shared by your team. To use it, archive your own brain first (Settings › Webshop › Brains), then join.',
    );
  });
});

describe('alreadyHaveBrain', () => {
  it('names the project and where to archive', () => {
    expect(alreadyHaveBrain('Webshop')).toBe(
      "You already have a brain for Webshop. To use your team's, archive your own first (Settings › Webshop › Brains), then join.",
    );
  });
});
