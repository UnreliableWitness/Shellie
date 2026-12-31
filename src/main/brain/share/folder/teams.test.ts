import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrainSchema, type Brain } from '../../../../shared/brain';
import type { OneDriveState } from '../../../platform/Platform';
import { CHANGES_DIR, MARKER, readMarker, writeMarker } from './layout';
import { MarkerReads } from './markers';
import {
  folderOfBrain,
  gitOnce,
  inspectFolder,
  lookAtTeams,
  shareInFlight,
  type TeamsDeps,
} from './teams';

let tmp: string;
let work: string;
let state: OneDriveState;
let brains: Brain[];
let d: TeamsDeps;

const mk = (...p: string[]) =>
  fs.mkdir(path.join(tmp, ...p), { recursive: true });
const brain = async (
  folder: string,
  over: {
    project?: string;
    organizationUrl?: string;
    name?: string;
    repository?: string;
  } = {},
) => {
  const at = path.join(work, folder);
  await fs.mkdir(at, { recursive: true });
  await writeMarker(at, {
    format: 1,
    id: folder,
    name: 'The brain',
    organizationUrl: 'https://customer.visualstudio.com',
    project: 'webshop',
    root: 'a'.repeat(40),
    sharedBy: 'Anna',
    sharedAt: '2026-12-18T09:00:00.000Z',
    ...over,
  });
  return at;
};
const joined = (connectionId: string, project: string, archived = false) =>
  BrainSchema.parse({
    id: `${connectionId}-${project}`,
    name: 'x',
    connectionId,
    project,
    path: '/x',
    createdAt: '2026-12-18T09:00:00.000Z',
    archived,
  });

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-teams-'));
  work = path.join(tmp, 'OneDrive-Contoso');
  await mk('OneDrive-Contoso');
  brains = [];
  state = {
    installed: true,
    running: true,
    accounts: [{ kind: 'work', name: 'Contoso', root: work }],
    libraries: [],
  };
  d = {
    brains: { list: () => brains },
    connections: {
      list: () => [
        {
          id: 'c1',
          organizationUrl: 'https://dev.azure.com/customer',
          project: 'Webshop',
          user: 'Ann',
        },
        {
          id: 'c2',
          organizationUrl: 'https://dev.azure.com/customer',
          project: 'Other',
          user: 'Ann',
        },
      ],
    },
    markers: new MarkerReads(),
    oneDrive: async () => state,
    git: gitOnce(async () => ({ state: 'ok', detail: '2.47.1' })),
    readMs: 3000,
  };
});
afterEach(() => fs.rm(tmp, { recursive: true, force: true }));

describe('lookAtTeams', () => {
  it('lists the channel folders and two found brains, one of them joined already', async () => {
    await mk('OneDrive-Contoso', 'Webshop - General');
    await brain('Webshop - General/Shellie brain - Webshop');
    await brain('Shellie brain - Other', { project: 'Other', name: 'Other' });
    brains = [joined('c2', 'Other')];
    expect(await lookAtTeams(d)).toEqual({
      oneDrive: 'ok',
      git: 'ok',
      gitVersion: '2.47.1',
      // a brain's own folder is none to share into
      folders: [
        {
          name: 'Webshop - General',
          path: path.join(work, 'Webshop - General'),
          account: 'Contoso',
        },
      ],
      brains: [
        {
          path: path.join(work, 'Shellie brain - Other'),
          name: 'Other',
          project: 'Other',
          connectionId: 'c2',
          alreadyHave: true,
          ready: true,
        },
        {
          path: path.join(work, 'Webshop - General', 'Shellie brain - Webshop'),
          name: 'The brain',
          project: 'webshop',
          connectionId: 'c1',
          alreadyHave: false,
          ready: true,
        },
      ],
    });
  });

  it('finds the project made from the marker’s repository, never one that only has its name', async () => {
    const gh = (id: string, project: string, repository: string) => ({
      id,
      organizationUrl: 'https://github.com/acme',
      project,
      user: 'Ann',
      github: {
        owner: 'acme',
        ownerKind: 'user' as const,
        board: null,
        repository,
      },
    });
    const github = { organizationUrl: 'https://github.com/acme' };
    await brain('Shellie brain - A', {
      ...github,
      project: 'Shop',
      repository: 'kwito',
    });
    await brain('Shellie brain - B', {
      ...github,
      project: 'Shop',
      repository: 'gone',
    });
    d.connections = {
      list: () => [gh('g1', 'Shop', 'droog'), gh('g2', 'Mine', 'kwito')],
    };
    expect((await lookAtTeams(d)).brains.map((b) => b.connectionId)).toEqual([
      'g2',
      null,
    ]);
  });

  it('a library added with Sync is a channel folder, and is searched', async () => {
    const at = path.join(tmp, 'Contoso', 'Webshop - General');
    await brain('../Contoso/Webshop - General/Shellie brain - Webshop');
    state.libraries = [{ name: 'Webshop - General', path: at }];
    const l = await lookAtTeams(d);
    expect(l.folders).toEqual([
      { name: 'Webshop - General', path: at, account: 'Contoso' },
    ]);
    expect(l.brains).toMatchObject([{ project: 'webshop', ready: true }]);
    expect((await inspectFolder(d, at)).synced).toBe(true);
  });

  it('an archived brain of the project is not one the person has; a project not added has no connection', async () => {
    await brain('Shellie brain - Webshop');
    await brain('Shellie brain - Z', { project: 'Elsewhere' });
    brains = [joined('c1', 'Webshop', true)];
    expect((await lookAtTeams(d)).brains).toMatchObject([
      { connectionId: 'c1', alreadyHave: false },
      { project: 'Elsewhere', connectionId: null, alreadyHave: false },
    ]);
  });

  it('says what is the matter with OneDrive, and still shows what is there when it is stopped', async () => {
    await brain('Shellie brain - Webshop');
    state = { ...state, running: false };
    const stopped = await lookAtTeams(d);
    expect(stopped.oneDrive).toBe('stopped');
    expect(stopped.brains).toHaveLength(1);
    // not known whether it runs: nothing says it is stopped
    state = { ...state, running: null };
    expect((await lookAtTeams(d)).oneDrive).toBe('ok');
    state = {
      installed: true,
      running: true,
      accounts: [{ kind: 'personal', name: 'Personal', root: work }],
      libraries: [],
    };
    expect(await lookAtTeams(d)).toMatchObject({
      oneDrive: 'personalOnly',
      folders: [],
      brains: [],
    });
    state = { installed: false, running: false, accounts: [], libraries: [] };
    expect((await lookAtTeams(d)).oneDrive).toBe('missing');
  });

  it('a brain whose file does not come down is not ready, keeps none waiting, and is read once', async () => {
    const slow = await brain('Shellie brain - Slow');
    await brain('Shellie brain - Webshop');
    const opened: string[] = [];
    let arrive = () => undefined as void;
    const arrived = new Promise<void>((r) => (arrive = r));
    d = {
      ...d,
      readMs: 200,
      markers: new MarkerReads(async (folder) => {
        opened.push(folder);
        if (folder === slow) await arrived;
        return readMarker(folder);
      }),
    };
    const unready = { path: slow, name: 'Slow', project: null, ready: false };
    expect((await lookAtTeams(d)).brains).toMatchObject([
      unready,
      { project: 'webshop', ready: true },
    ]);
    expect((await lookAtTeams(d)).brains[0]).toMatchObject(unready);
    expect(opened.filter((f) => f === slow)).toHaveLength(1);
    arrive();
    await expect
      .poll(async () => (await lookAtTeams(d)).brains[0])
      .toMatchObject({ project: 'webshop', ready: true });
  });

  it('is not stopped by one that is damaged, newer, or has no file yet', async () => {
    for (const [name, text] of [
      ['A', '{ nope'],
      ['B', '{"format":2}'],
    ]) {
      await mk('OneDrive-Contoso', `Shellie brain - ${name}`, CHANGES_DIR);
      await fs.writeFile(
        path.join(work, `Shellie brain - ${name}`, CHANGES_DIR, MARKER),
        text,
      );
    }
    await mk('OneDrive-Contoso', 'Shellie brain - C');
    expect(
      (await lookAtTeams(d)).brains.map((b) => [b.name, b.project, b.ready]),
    ).toEqual([
      // arrived, but not one this Shellie can use: joining says why
      ['A', null, true],
      ['B', null, true],
      ['C', null, false],
    ]);
  });
});

it('a brain whose file or folder cannot be read now is not ready, in a look and an inspect', async () => {
  const at = await brain('Shellie brain - Webshop');
  const fail = () =>
    Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' }));
  const away = { ...d, markers: new MarkerReads(fail) };
  expect((await lookAtTeams(away)).brains).toMatchObject([{ ready: false }]);
  expect((await inspectFolder(away, at)).brain?.ready).toBe(false);
  // whether there is a copy cannot be told
  const real = fs.readdir as (p: unknown, o?: unknown) => Promise<never>;
  const readdir = vi
    .spyOn(fs, 'readdir')
    .mockImplementation((p: unknown, o?: unknown) =>
      String(p) === path.join(at, CHANGES_DIR) ? fail() : real(p, o),
    );
  expect((await inspectFolder(d, at)).brain).toMatchObject({
    path: at,
    ready: false,
  });
  readdir.mockRestore();
});

describe('gitOnce', () => {
  it('asks again until git is good, then never again', async () => {
    const answers = [
      { state: 'missing', detail: null },
      { state: 'ok', detail: '2.30.1' },
      { state: 'ok', detail: '2.33.0' },
    ];
    let asked = 0;
    const git = gitOnce(async () => answers[asked++]);
    expect(await git()).toEqual({ git: 'missing', gitVersion: null });
    expect(await git()).toEqual({ git: 'old', gitVersion: '2.30.1' });
    expect(await git()).toEqual({ git: 'ok', gitVersion: '2.33.0' });
    expect(await git()).toEqual({ git: 'ok', gitVersion: '2.33.0' });
    expect(asked).toBe(3);
  });
});

describe('shareInFlight', () => {
  it('gives calls made while one runs its answer, and asks again after', async () => {
    let finish: (n: number) => void = () => undefined;
    const fn = vi.fn(
      () => new Promise<number>((resolve) => (finish = resolve)),
    );
    const look = shareInFlight(fn);
    const a = look();
    const b = look();
    expect(fn).toHaveBeenCalledTimes(1);
    finish(1);
    expect(await a).toBe(1);
    expect(await b).toBe(1);
    const c = look();
    expect(fn).toHaveBeenCalledTimes(2);
    finish(2);
    expect(await c).toBe(2);
  });

  it('gives a failure to every caller, and the next call tries again', async () => {
    let fail: (e: Error) => void = () => undefined;
    const fn = vi
      .fn<() => Promise<number>>()
      .mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
      .mockResolvedValueOnce(3);
    const look = shareInFlight(fn);
    const a = look();
    const b = look();
    fail(new Error('no OneDrive'));
    await expect(a).rejects.toThrow('no OneDrive');
    await expect(b).rejects.toThrow('no OneDrive');
    expect(await look()).toBe(3);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('inspectFolder', () => {
  it('reads a brain folder picked by hand, and sees a copy of its file', async () => {
    const at = await brain('Shellie brain - Webshop');
    expect(await inspectFolder(d, at)).toEqual({
      synced: true,
      writable: true,
      duplicateMarker: false,
      brain: {
        path: at,
        name: 'The brain',
        project: 'webshop',
        connectionId: 'c1',
        alreadyHave: false,
        ready: true,
      },
    });
    await fs.writeFile(path.join(at, CHANGES_DIR, 'Brain-LAPTOP.json'), '{}');
    expect((await inspectFolder(d, at)).duplicateMarker).toBe(true);
  });

  it('finds the brain in a channel folder, first the one the person can join', async () => {
    await brain('Chan/Shellie brain - A', { project: 'Elsewhere' });
    const at = await brain('Chan/Shellie brain - B');
    expect(
      (await inspectFolder(d, path.join(work, 'Chan'))).brain,
    ).toMatchObject({ path: at, connectionId: 'c1' });
  });

  it('a renamed brain folder is one too; a folder that only holds a Shellie folder is not', async () => {
    const at = await brain('Renamed');
    expect((await inspectFolder(d, at)).brain?.path).toBe(at);
    await mk('repos', CHANGES_DIR);
    expect(await inspectFolder(d, path.join(tmp, 'repos'))).toEqual({
      synced: false,
      writable: true,
      duplicateMarker: false,
      brain: null,
    });
  });

  it('a folder that is gone can hold nothing', async () => {
    expect(await inspectFolder(d, path.join(tmp, 'gone'))).toEqual({
      synced: false,
      writable: false,
      duplicateMarker: false,
      brain: null,
    });
  });
});

describe('folderOfBrain', () => {
  const of = (picked: string, id: string, ms = 3000) =>
    folderOfBrain(d.markers, picked, id, ms);

  it('is the folder, or the one of this brain right inside it', async () => {
    const one = await brain('General/Shellie brain - One');
    const two = await brain('General/Shellie brain - Two');
    const id = 'General/Shellie brain - Two';
    expect(await of(two, id)).toBe(two);
    expect(await of(path.join(work, 'General'), id)).toBe(two);
    await expect(of(one, id)).rejects.toThrow(
      'This folder holds another brain.',
    );
  });
  it('takes none of two copies, nor one while another is not here yet', async () => {
    const id = 'General/Shellie brain - One';
    const one = await brain(id);
    const copy = path.join(work, 'General', 'Shellie brain - One (1)');
    await fs.cp(one, copy, { recursive: true });
    const channel = path.join(work, 'General');
    await expect(of(channel, id)).rejects.toThrow(
      'There are two copies of this brain in that folder. Choose the folder of the brain itself.',
    );
    expect(await of(copy, id)).toBe(copy);
    const half = new MarkerReads((folder) =>
      folder === copy ? new Promise(() => undefined) : readMarker(folder),
    );
    await expect(folderOfBrain(half, channel, id, 20)).rejects.toThrow(
      'OneDrive has not brought the files',
    );
  });
  it('refuses a brain whose file OneDrive made a copy of', async () => {
    const at = await brain('Shellie brain - One');
    const file = path.join(at, CHANGES_DIR, MARKER);
    await fs.copyFile(file, file.replace(/\.json$/, '-PC.json'));
    await expect(of(work, 'Shellie brain - One')).rejects.toThrow(
      'This folder has two brain files. Ask the person who shared it to remove the copy.',
    );
  });
  it('says when there is none', async () => {
    await mk('OneDrive-Contoso', 'General');
    const none = 'There is no shared brain in this folder.';
    await expect(of(path.join(work, 'General'), 'x')).rejects.toThrow(none);
    await expect(of(path.join(work, 'gone'), 'x')).rejects.toThrow(none);
  });
  it('says when OneDrive has not brought it yet, or it cannot be used', async () => {
    const at = await brain('Shellie brain - One');
    const hangs = new MarkerReads(() => new Promise(() => undefined));
    await expect(folderOfBrain(hangs, at, 'x', 20)).rejects.toThrow(
      'OneDrive has not brought the files of this folder to this computer yet.',
    );
    const file = path.join(at, CHANGES_DIR, MARKER);
    const text = await fs.readFile(file, 'utf8');
    await fs.writeFile(
      file,
      JSON.stringify({ ...JSON.parse(text), format: 2 }),
    );
    await expect(of(at, 'x')).rejects.toThrow('update Shellie');
    await fs.writeFile(file, '{ half');
    await expect(of(at, 'x')).rejects.toThrow(
      "This folder's brain file is damaged. Ask the person who shared it.",
    );
  });
});
