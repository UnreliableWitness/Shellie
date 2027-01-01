import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ConnectionStore,
  normalizeOrganizationUrl,
  organizationSlug,
  TokenUnavailableError,
} from './ConnectionStore';
import { fakeCrypto } from '../test-helpers/fakeCrypto';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const file = () => {
  const d = mkdtempSync(path.join(os.tmpdir(), 'shellie-conn-'));
  dirs.push(d);
  return path.join(d, 'connections.json');
};

describe('loopback seam', () => {
  it('accepts loopback http only when allowed', () => {
    expect(() =>
      normalizeOrganizationUrl('http://127.0.0.1:5555/org'),
    ).toThrow();
    expect(
      normalizeOrganizationUrl('http://127.0.0.1:5555/org', {
        allowLoopbackHttp: true,
      }),
    ).toBe('http://127.0.0.1:5555/org');
  });
  it('a strict store rejects localhost', () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    expect(() => store.normalizeUrl('http://localhost:5555/org')).toThrow();
  });
});

describe('normalizeOrganizationUrl', () => {
  it('accepts dev.azure.com org URLs with extra path or slash', () => {
    expect(
      normalizeOrganizationUrl('https://dev.azure.com/unreliablewitness/'),
    ).toBe('https://dev.azure.com/unreliablewitness');
    expect(
      normalizeOrganizationUrl(
        'https://dev.azure.com/unreliablewitness/Shellie/_workitems',
      ),
    ).toBe('https://dev.azure.com/unreliablewitness');
    expect(normalizeOrganizationUrl('  dev.azure.com/Contoso ')).toBe(
      'https://dev.azure.com/Contoso',
    );
  });
  it('accepts visualstudio.com org URLs', () => {
    expect(
      normalizeOrganizationUrl('https://contoso.visualstudio.com/Project'),
    ).toBe('https://contoso.visualstudio.com');
  });
  it('rejects other hosts and a missing org', () => {
    expect(() => normalizeOrganizationUrl('https://github.com/x')).toThrow(
      /dev\.azure\.com/,
    );
    expect(() => normalizeOrganizationUrl('https://dev.azure.com/')).toThrow(
      /organization/,
    );
  });
  it('derives the slug', () => {
    expect(organizationSlug('https://dev.azure.com/unreliablewitness')).toBe(
      'unreliablewitness',
    );
    expect(organizationSlug('https://contoso.visualstudio.com')).toBe(
      'contoso',
    );
    expect(organizationSlug('https://github.com/acme')).toBe('acme');
  });
});

describe('ConnectionStore', () => {
  it('saves a connection with an encrypted token and lists it without the token', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    const c = await store.save({
      organizationUrl: 'https://dev.azure.com/unreliablewitness/',
      project: 'Shellie',
      pat: 'secret-pat',
    });
    expect(c).toMatchObject({
      name: 'unreliablewitness',
      organizationUrl: 'https://dev.azure.com/unreliablewitness',
      project: 'Shellie',
      user: null,
      status: 'unknown',
      checkedAt: null,
      userUniqueName: null,
    });
    expect(store.list()).toEqual([c]);
    expect(JSON.stringify(store.list())).not.toContain('secret-pat');
    expect(readFileSync(f, 'utf8')).not.toContain('secret-pat');
    expect(await store.token(c.id)).toBe('secret-pat');
  });

  it('patch changes workItemOnStart and keeps the token and status', async () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    await store.load();
    const c = await store.save({
      organizationUrl: 'https://dev.azure.com/unreliablewitness/',
      project: 'Shellie',
      pat: 'secret-pat',
    });
    await store.setStatus(c.id, 'ok', 'Dries', 'd@x.com');
    const patched = await store.patch(c.id, {
      workItemOnStart: {
        moveToInProgress: true,
        assignToMe: false,
        stateOverrides: {},
      },
    });
    expect(patched).toMatchObject({
      status: 'ok',
      user: 'Dries',
    });
    expect(patched.workItemOnStart.assignToMe).toBe(false);
    expect(store.get(c.id).status).toBe('ok');
    expect(await store.token(c.id)).toBe('secret-pat');
    await expect(store.patch('ghost', {})).rejects.toThrow(
      /Unknown connection/,
    );
  });
  it('patch sets the default repository and null clears it', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    const c = await store.save({
      organizationUrl: 'https://dev.azure.com/unreliablewitness/',
      project: 'Shellie',
      pat: 'secret-pat',
    });
    expect(c.defaultRepoId).toBeUndefined();
    expect(
      (await store.patch(c.id, { defaultRepoId: 'r2' })).defaultRepoId,
    ).toBe('r2');
    // Another setting's patch leaves it alone, and it survives a reload.
    await store.patch(c.id, {
      workItemOnStart: {
        moveToInProgress: false,
        assignToMe: false,
        stateOverrides: {},
      },
    });
    const again = new ConnectionStore(f, fakeCrypto());
    await again.load();
    expect(again.get(c.id).defaultRepoId).toBe('r2');
    // A new token saves the connection again and keeps it.
    const resaved = await again.save({
      id: c.id,
      organizationUrl: 'https://dev.azure.com/unreliablewitness/',
      project: 'Shellie',
      pat: 'new-pat',
    });
    expect(resaved.defaultRepoId).toBe('r2');
    expect(
      (await again.patch(c.id, { defaultRepoId: null })).defaultRepoId,
    ).toBeUndefined();
  });
  it('reloads from disk and still decrypts', async () => {
    const f = file();
    const a = new ConnectionStore(f, fakeCrypto());
    await a.load();
    const c = await a.save({
      organizationUrl: 'https://dev.azure.com/o',
      project: 'P',
      pat: 'tok',
    });
    const b = new ConnectionStore(f, fakeCrypto());
    await b.load();
    expect(b.list()).toEqual([c]);
    expect(await b.token(c.id)).toBe('tok');
  });

  it('setStatus stores userUniqueName', async () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    await store.load();
    const c = await store.save({
      organizationUrl: 'https://dev.azure.com/o',
      project: 'P',
      pat: 'tok',
    });
    expect(c.userUniqueName).toBeNull();
    const updated = await store.setStatus(c.id, 'ok', 'Dries', 'd@x.com');
    expect(updated.userUniqueName).toBe('d@x.com');
  });

  it('loads an old file without userUniqueName as null', async () => {
    const f = file();
    writeFileSync(
      f,
      JSON.stringify({
        version: 1,
        connections: [
          {
            id: 'c1',
            name: 'o',
            organizationUrl: 'https://dev.azure.com/o',
            project: 'P',
            user: 'Dries',
            status: 'ok',
            checkedAt: null,
            tokenCiphertext: 'x',
          },
        ],
      }),
    );
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    expect(store.get('c1').userUniqueName).toBeNull();
  });

  it('reads a connections file saved before providers existed as Azure DevOps', async () => {
    const f = file();
    writeFileSync(
      f,
      JSON.stringify({
        version: 1,
        connections: [
          {
            id: 'c1',
            name: 'o',
            organizationUrl: 'https://dev.azure.com/o',
            project: 'P',
            user: 'Dries',
            status: 'ok',
            checkedAt: null,
            tokenCiphertext: 'x',
          },
        ],
      }),
    );
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    expect(store.list()[0].provider).toBe('azure-devops');
  });

  it('keeps the provider it saved', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    await store.save({
      organizationUrl: 'https://github.com/o',
      project: '',
      pat: 'tok',
      provider: 'github',
      github: { owner: 'o', ownerKind: 'user', board: null },
    });
    const again = new ConnectionStore(f, fakeCrypto());
    await again.load();
    expect(again.list()[0].provider).toBe('github');
  });

  it('stores the on-start options it was given, keeps them on a re-save without, and defaults old files', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    const options = {
      moveToInProgress: false,
      assignToMe: true,
      stateOverrides: {},
    };
    const c = await store.save({
      organizationUrl: 'https://dev.azure.com/o',
      project: 'P',
      pat: 'tok',
      workItemOnStart: options,
    });
    expect(c.workItemOnStart).toEqual(options);
    await store.save({
      id: c.id,
      organizationUrl: 'https://dev.azure.com/o',
      project: 'P',
      pat: 'tok2',
    });
    const again = new ConnectionStore(f, fakeCrypto());
    await again.load();
    expect(again.get(c.id).workItemOnStart).toEqual(options);
    writeFileSync(
      f,
      JSON.stringify({
        version: 1,
        connections: [
          {
            id: 'c1',
            name: 'o',
            organizationUrl: 'https://dev.azure.com/o',
            project: 'P',
            user: null,
            status: 'ok',
            checkedAt: null,
            tokenCiphertext: 'x',
          },
        ],
      }),
    );
    const old = new ConnectionStore(f, fakeCrypto());
    await old.load();
    expect(old.get('c1').workItemOnStart).toEqual({
      moveToInProgress: true,
      assignToMe: true,
      stateOverrides: {},
    });
  });

  it('updates an existing connection by id and resets its status', async () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    await store.load();
    const c = await store.save({
      organizationUrl: 'https://dev.azure.com/o',
      project: 'P',
      pat: 'tok',
    });
    await store.setStatus(c.id, 'ok', 'Dries');
    const updated = await store.save({
      id: c.id,
      name: 'Client',
      organizationUrl: 'https://dev.azure.com/o',
      project: 'Q',
      pat: 'tok2',
    });
    expect(updated).toMatchObject({
      id: c.id,
      name: 'Client',
      project: 'Q',
      status: 'unknown',
      user: null,
    });
    expect(store.list()).toHaveLength(1);
    expect(await store.token(c.id)).toBe('tok2');
  });

  it('refuses to save when encryption is unavailable', async () => {
    const store = new ConnectionStore(file(), fakeCrypto(false));
    await store.load();
    await expect(
      store.save({
        organizationUrl: 'https://dev.azure.com/o',
        project: 'P',
        pat: 'tok',
      }),
    ).rejects.toThrow(/encryption/i);
    expect(store.list()).toEqual([]);
  });

  it('rejects an empty pat or project', async () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    await store.load();
    await expect(
      store.save({
        organizationUrl: 'https://dev.azure.com/o',
        project: '',
        pat: 'tok',
      }),
    ).rejects.toThrow(/project/i);
    await expect(
      store.save({
        organizationUrl: 'https://dev.azure.com/o',
        project: 'P',
        pat: '  ',
      }),
    ).rejects.toThrow(/token/i);
  });

  it('removes and reports unknown ids', async () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    await store.load();
    const c = await store.save({
      organizationUrl: 'https://dev.azure.com/o',
      project: 'P',
      pat: 'tok',
    });
    await store.remove(c.id);
    expect(store.list()).toEqual([]);
    expect(() => store.get(c.id)).toThrow(/Unknown connection/);
    await expect(store.token(c.id)).rejects.toThrow(/Unknown connection/);
  });

  it('turns a decrypt failure into a readable error', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    const c = await store.save({
      organizationUrl: 'https://dev.azure.com/o',
      project: 'P',
      pat: 'tok',
    });
    const broken = new ConnectionStore(f, {
      ...fakeCrypto(),
      decrypt: async () => {
        throw new Error('bad key');
      },
    });
    await broken.load();
    await expect(broken.token(c.id)).rejects.toThrow(/could not be decrypted/);
  });

  it('keeps why a decrypt failed, never the token, and stops trying until the token is saved again', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    const c = await store.save({
      organizationUrl: 'https://dev.azure.com/o',
      project: 'P',
      pat: 'secret-pat',
    });
    let decrypts = 0;
    const broken = new ConnectionStore(f, {
      ...fakeCrypto(),
      decrypt: async () => {
        decrypts++;
        throw new TypeError('Error while decrypting the ciphertext');
      },
    });
    await broken.load();
    const e = await broken.token(c.id).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(TokenUnavailableError);
    const err = e as TokenUnavailableError;
    expect(err.reason).toBe('TypeError: Error while decrypting the ciphertext');
    expect(err.cause).toBeInstanceOf(TypeError);
    expect(JSON.stringify([err.message, err.reason])).not.toMatch(/secret-pat/);
    await expect(broken.token(c.id)).rejects.toBe(err);
    expect(decrypts).toBe(1);
    await broken.save({
      id: c.id,
      organizationUrl: 'https://dev.azure.com/o',
      project: 'P',
      pat: 'new-pat',
    });
    await expect(broken.token(c.id)).rejects.toThrow(/could not be decrypted/);
    expect(decrypts).toBe(2);
  });

  it('keeps a stored record with an invalid organization URL but never serves its token', async () => {
    const f = file();
    const lax = new ConnectionStore(f, fakeCrypto(), {
      allowLoopbackHttp: true,
    });
    await lax.load();
    const c = await lax.save({
      organizationUrl: 'http://localhost:1/org',
      project: 'P',
      pat: 'tok',
    });
    await lax.setStatus(c.id, 'ok', 'Someone');
    const strict = new ConnectionStore(f, fakeCrypto());
    await strict.load();
    expect(strict.list().map((x) => [x.id, x.status])).toEqual([
      [c.id, 'unauthorized'],
    ]);
    await expect(strict.token(c.id)).rejects.toThrow(
      'This connection has an invalid organization URL; remove it and add it again',
    );
  });

  it('backs up a corrupt file and starts empty', async () => {
    const f = file();
    writeFileSync(f, '{ nope');
    const store = new ConnectionStore(f, fakeCrypto());
    const r = await store.load();
    expect(r.recovered).toBe(true);
    expect(store.list()).toEqual([]);
  });
});

describe('GitHub connections', () => {
  const board = (number: number, title = 'Board') => ({
    number,
    id: `PVT_${number}`,
    title,
    statusFieldId: 'F',
    iterationFieldId: null,
  });
  const input = (
    owner: string,
    b: ReturnType<typeof board> | null,
    extra: { organizationUrl?: string; id?: string } = {},
  ) => ({
    organizationUrl:
      extra.organizationUrl ?? `github.com/${owner.toLowerCase()}`,
    project: '',
    pat: 'ghp_x',
    provider: 'github' as const,
    id: extra.id,
    github: { owner, ownerKind: 'organization' as const, board: b },
  });

  it('keeps the owner as GitHub spells it and names the project after the board', async () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    await store.load();
    const c = await store.save(input('Acme', board(3, 'Shellie Test')));
    expect(c.organizationUrl).toBe('https://github.com/Acme');
    expect(c.project).toBe('Shellie Test');
    expect(c.github?.board?.number).toBe(3);
    expect(store.get(c.id).github?.owner).toBe('Acme');
  });

  it('names a board-less project after the owner', async () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    await store.load();
    expect((await store.save(input('Acme', null))).project).toBe('Acme');
  });

  it('refuses a second connection with the same owner and board, any casing', async () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    await store.load();
    await store.save(input('Acme', board(3)));
    await expect(store.save(input('acme', board(3)))).rejects.toThrow(
      'This project is already connected.',
    );
    await store.save(input('Acme', board(4)));
  });

  it('refuses a second board-less connection for an owner, but not editing the first', async () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    await store.load();
    const first = await store.save(input('Acme', null));
    await expect(store.save(input('ACME', null))).rejects.toThrow(
      'This project is already connected.',
    );
    await store.save(input('Acme', null, { id: first.id }));
  });

  const ofRepository = (repository: string, id?: string) => {
    const base = input('Acme', null, { id });
    return {
      ...base,
      project: repository,
      github: { ...base.github, repository },
    };
  };

  it('keeps two repositories of one owner as two projects, named after them', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    await store.save(input('Acme', null));
    const kwito = await store.save(ofRepository('kwito'));
    const droog = await store.save(ofRepository('droog'));
    expect([kwito.project, droog.project]).toEqual(['kwito', 'droog']);
    await expect(store.save(ofRepository('Kwito'))).rejects.toThrow(
      'This project is already connected.',
    );
    const again = new ConnectionStore(f, fakeCrypto());
    await again.load();
    expect(again.get(kwito.id).github?.repository).toBe('kwito');
  });

  it('renames a project made from a repository, and no other', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    const whole = await store.save(input('Acme', null));
    const made = await store.save(ofRepository('kwito'));
    expect((await store.rename(made.id, ' Shop ')).project).toBe('Shop');
    await expect(store.rename(made.id, ' ')).rejects.toThrow();
    await expect(store.rename(whole.id, 'Shop')).rejects.toThrow();
    const again = new ConnectionStore(f, fakeCrypto());
    await again.load();
    expect(again.list().map((c) => c.project)).toEqual([whole.project, 'Shop']);
  });

  it('keeps the repository and the name when only the token or board is saved', async () => {
    const store = new ConnectionStore(file(), fakeCrypto());
    await store.load();
    const made = ofRepository('kwito');
    const startsWith = [
      { name: 'kwito', role: 'work' as const },
      { name: 'docs', role: 'reference' as const },
    ];
    const c = await store.save({
      ...made,
      project: 'Shop',
      github: { ...made.github, startsWith },
    });
    const next = await store.save(input('Acme', board(3), { id: c.id }));
    expect(next.project).toBe('Shop');
    expect(next.github).toMatchObject({
      repository: 'kwito',
      startsWith,
      board: { number: 3 },
    });
  });

  it('saves a new token for each of two projects that look the same', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    const a = await store.save(ofRepository('kwito'));
    const b = await store.save(ofRepository('droog'));
    // What an older Shellie leaves: it does not know the field.
    const raw = JSON.parse(readFileSync(f, 'utf8'));
    for (const c of raw.connections) delete c.github.repository;
    writeFileSync(f, JSON.stringify(raw));
    const again = new ConnectionStore(f, fakeCrypto());
    await again.load();
    for (const id of [a.id, b.id])
      await again.save({ ...input('Acme', null, { id }), pat: 'ghp_new' });
    expect(await again.token(a.id)).toBe('ghp_new');
    expect(await again.token(b.id)).toBe('ghp_new');
  });

  it('opens and saves a file from before a project could be a repository unchanged', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    const c = await store.save(input('Acme', null));
    const before = JSON.parse(readFileSync(f, 'utf8'));
    expect(before.connections[0].github).not.toHaveProperty('repository');
    const again = new ConnectionStore(f, fakeCrypto());
    await again.load();
    await again.patch(c.id, { workItemOnStart: c.workItemOnStart });
    expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual(before);
  });

  it('rejects an address that is not github.com and survives a reload', async () => {
    const f = file();
    const store = new ConnectionStore(f, fakeCrypto());
    await store.load();
    await expect(
      store.save(
        input('Acme', null, { organizationUrl: 'https://example.com/Acme' }),
      ),
    ).rejects.toThrow(/github\.com/);
    const c = await store.save(input('Acme', null));
    const again = new ConnectionStore(f, fakeCrypto());
    await again.load();
    expect(await again.token(c.id)).toBe('ghp_x');
    expect(again.get(c.id).organizationUrl).toBe('https://github.com/Acme');
  });
});
