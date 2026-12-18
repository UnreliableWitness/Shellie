import { describe, expect, it } from 'vitest';
import type { TeamsBrain, TeamsLook } from '../../../../shared/brainShare';
import {
  joinTeamsSteps,
  oneDriveStep,
  ordered,
  shareTeamsSteps,
} from './guideSteps';

const look = (o: Partial<TeamsLook> = {}): TeamsLook => ({
  oneDrive: 'ok',
  git: 'ok',
  gitVersion: '2.47.1',
  folders: [],
  brains: [],
  ...o,
});
const folder = (path: string) => ({ name: path, path, account: 'Work' });
const brain = (o: Partial<TeamsBrain> = {}): TeamsBrain => ({
  path: '/od/brain',
  name: 'Team brain',
  project: 'Acme',
  connectionId: 'c1',
  alreadyHave: false,
  ready: true,
  ...o,
});
const states = (s: { state: string }[]) => s.map((x) => x.state);

describe('ordered', () => {
  it('marks everything done when all is ok', () => {
    const s = ordered([
      { id: 'a', title: 'A', ok: true },
      { id: 'b', title: 'B', ok: true },
    ]);
    expect(states(s)).toEqual(['done', 'done']);
  });
  it('the first step not ok is now, the ones after it are todo', () => {
    const s = ordered([
      { id: 'a', title: 'A', ok: true },
      { id: 'b', title: 'B', ok: false },
      { id: 'c', title: 'C', ok: false },
    ]);
    expect(states(s)).toEqual(['done', 'now', 'todo']);
  });
  it('a failed check is a problem, and keeps its note', () => {
    const s = ordered([
      { id: 'a', title: 'A', note: 'n', ok: false, problem: true },
    ]);
    expect(s).toEqual([{ id: 'a', title: 'A', note: 'n', state: 'problem' }]);
  });
  it('a step that could not be checked is never done, and does not stop the guide', () => {
    const s = ordered([
      { id: 'a', title: 'A', ok: false, skip: true },
      { id: 'b', title: 'B', ok: false },
    ]);
    expect(s).toEqual([
      { id: 'a', title: 'A', state: 'todo' },
      { id: 'b', title: 'B', state: 'now' },
    ]);
  });
  it('a step that is ok after one that is not stays done', () => {
    const s = ordered([
      { id: 'a', title: 'A', ok: false, problem: true },
      { id: 'b', title: 'B', ok: true },
      { id: 'c', title: 'C', ok: false, problem: true },
    ]);
    expect(states(s)).toEqual(['problem', 'done', 'todo']);
  });
});

describe('oneDriveStep', () => {
  it('says what it sees', () => {
    expect(oneDriveStep(look({ oneDrive: 'missing' }))).toMatchObject({
      ok: false,
      problem: true,
      title: "OneDrive isn't installed",
    });
    expect(oneDriveStep(look({ oneDrive: 'stopped' }))).toMatchObject({
      ok: false,
      problem: true,
      title: "OneDrive isn't running",
    });
    expect(oneDriveStep(look({ oneDrive: 'personalOnly' }))).toMatchObject({
      ok: false,
      problem: true,
      title:
        'OneDrive is signed in to a personal account only. Sign in to your work account.',
    });
    expect(oneDriveStep(look())).toMatchObject({
      ok: true,
      problem: false,
      title: 'OneDrive is running',
    });
  });
  it('is only looking before the first answer', () => {
    expect(oneDriveStep(null)).toMatchObject({
      ok: false,
      problem: false,
      note: 'Looking…',
    });
  });
});

describe('shareTeamsSteps', () => {
  const base = {
    known: new Set<string>(),
    pick: null,
    checked: false,
    shared: false,
  };
  const titles = [
    'OneDrive is running',
    "Add the channel's folder to your OneDrive",
    'Pick the channel folder',
    'Check the brain',
    'Share, and tell your colleagues',
  ];
  it('starts looking: the first step is now, never a problem', () => {
    const s = shareTeamsSteps({ ...base, look: null });
    expect(states(s)).toEqual(['now', 'todo', 'todo', 'todo', 'todo']);
    expect(s[0].note).toBe('Looking…');
  });
  it('a problem with OneDrive stops at step 1', () => {
    const s = shareTeamsSteps({ ...base, look: look({ oneDrive: 'stopped' }) });
    expect(states(s)).toEqual(['problem', 'todo', 'todo', 'todo', 'todo']);
  });
  it('waits for a folder', () => {
    const s = shareTeamsSteps({ ...base, look: look() });
    expect(s.map((x) => x.title)).toEqual(titles);
    expect(states(s)).toEqual(['done', 'now', 'todo', 'todo', 'todo']);
  });
  it('any listed folder is enough when none was known', () => {
    const s = shareTeamsSteps({
      ...base,
      look: look({ folders: [folder('/a')] }),
    });
    expect(states(s)).toEqual(['done', 'done', 'now', 'todo', 'todo']);
  });
  it('another one keeps step 2 open until a new folder shows up', () => {
    const known = new Set(['/a']);
    expect(
      states(
        shareTeamsSteps({
          ...base,
          known,
          look: look({ folders: [folder('/a')] }),
        }),
      )[1],
    ).toBe('now');
    expect(
      states(
        shareTeamsSteps({
          ...base,
          known,
          look: look({ folders: [folder('/a'), folder('/b')] }),
        }),
      )[1],
    ).toBe('done');
  });
  it('a pick makes step 2 and 3 done, even by hand', () => {
    const s = shareTeamsSteps({
      ...base,
      look: look(),
      pick: { path: '/x', name: 'x' },
    });
    expect(states(s)).toEqual(['done', 'done', 'done', 'now', 'todo']);
  });
  it('checked then shared', () => {
    const pick = { path: '/x', name: 'x' };
    expect(
      states(shareTeamsSteps({ ...base, look: look(), pick, checked: true })),
    ).toEqual(['done', 'done', 'done', 'done', 'now']);
    expect(
      states(
        shareTeamsSteps({
          ...base,
          look: look(),
          pick,
          checked: true,
          shared: true,
        }),
      ),
    ).toEqual(['done', 'done', 'done', 'done', 'done']);
  });
});

describe('joinTeamsSteps', () => {
  const base = { joined: false };
  it('looking', () => {
    const s = joinTeamsSteps({ ...base, look: null, brain: null });
    expect(states(s)).toEqual(['now', 'todo', 'todo', 'todo', 'todo']);
  });
  it('waits for the folder', () => {
    const s = joinTeamsSteps({ ...base, look: look(), brain: null });
    expect(s.map((x) => x.title)).toEqual([
      'OneDrive is running',
      "The channel's folder is in your OneDrive",
      'The project is in Shellie',
      'Git is installed',
      'Join',
    ]);
    expect(states(s)).toEqual(['done', 'now', 'todo', 'done', 'todo']);
  });
  it('a folder OneDrive has not filled yet is not done', () => {
    const s = joinTeamsSteps({
      ...base,
      look: look(),
      brain: brain({ ready: false, project: null, connectionId: null }),
    });
    expect(states(s)[1]).toBe('now');
    expect(s[1].note).toBe(
      "OneDrive is still bringing the folder's files. Shellie goes on when they are here.",
    );
  });
  it('the project step names the project and waits for a connection', () => {
    const s = joinTeamsSteps({
      ...base,
      look: look(),
      brain: brain({ connectionId: null }),
    });
    expect(s[2].title).toBe('The Acme project is in Shellie');
    expect(states(s)).toEqual(['done', 'done', 'now', 'done', 'todo']);
  });
  it('old git is a problem with its version', () => {
    const s = joinTeamsSteps({
      ...base,
      look: look({ git: 'old', gitVersion: '2.30.0' }),
      brain: brain(),
    });
    expect(s[3]).toMatchObject({
      state: 'problem',
      title: 'This is git 2.30.0. Shellie needs 2.33 or newer.',
    });
  });
  it('missing git is a problem', () => {
    const s = joinTeamsSteps({
      ...base,
      look: look({ git: 'missing', gitVersion: null }),
      brain: brain(),
    });
    expect(s[3]).toMatchObject({
      state: 'problem',
      title: "Git isn't installed",
    });
  });
  it('old git without a version still reads well', () => {
    const s = joinTeamsSteps({
      ...base,
      look: look({ git: 'old', gitVersion: null }),
      brain: brain(),
    });
    expect(s[3].title).toBe(
      'This git is too old. Shellie needs 2.33 or newer.',
    );
  });
  it('a project with a brain of its own is a problem', () => {
    const s = joinTeamsSteps({
      ...base,
      look: look(),
      brain: brain({ alreadyHave: true }),
    });
    expect(s[2]).toMatchObject({
      state: 'problem',
      title: 'The Acme project has a brain already',
    });
  });
  it('a brain whose project cannot be read is not ticked, and goes on', () => {
    const s = joinTeamsSteps({
      ...base,
      look: look(),
      brain: brain({ project: null, connectionId: null }),
    });
    expect(states(s)).toEqual(['done', 'done', 'todo', 'done', 'now']);
  });
  it('ready to join, then joined', () => {
    expect(
      states(joinTeamsSteps({ ...base, look: look(), brain: brain() })),
    ).toEqual(['done', 'done', 'done', 'done', 'now']);
    expect(
      states(joinTeamsSteps({ joined: true, look: look(), brain: brain() })),
    ).toEqual(['done', 'done', 'done', 'done', 'done']);
  });
});
