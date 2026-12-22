import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import {
  cleanupTempRepos,
  git as rawGit,
  makeRepo,
} from '../test-helpers/gitRepo';
import {
  mergeTeamPauseJson,
  parseTeamPause,
  readTeamPause,
  setTeamPause,
  TEAM_PAUSE_FILE,
  UNREADABLE_PAUSE,
} from './teamPause';

const git = new GitClient();
const anna = { installId: 'install-anna', name: 'Anna Peeters' };
let brain: string;
const subject = () => rawGit(brain, 'log', '-1', '--format=%s').trim();

beforeEach(() => {
  brain = makeRepo('brain');
});
afterEach(() => cleanupTempRepos());

describe('the pause for the whole team', () => {
  it('nothing in the brain: not paused', async () => {
    expect(await readTeamPause(git, brain)).toBeNull();
  });

  it('a pause is one commit of its own file, with who, when and the reason in a line; resuming is another', async () => {
    await setTeamPause({ git, person: anna }, brain, {
      at: '2026-12-07T13:02:00.000Z',
      reason: '  The reviewer\nposts twice  ',
    });
    expect(subject()).toBe('Brain: bot pause for the whole team');
    expect(
      rawGit(brain, 'show', '--name-only', '--format=', 'HEAD').trim(),
    ).toBe(TEAM_PAUSE_FILE);
    expect(await readTeamPause(git, brain)).toEqual({
      by: 'Anna Peeters',
      installId: 'install-anna',
      at: '2026-12-07T13:02:00.000Z',
      reason: 'The reviewer posts twice',
    });
    await setTeamPause({ git, person: anna }, brain, null);
    expect(subject()).toBe('Brain: bot resume for the whole team');
    expect(await readTeamPause(git, brain)).toBeNull();
  });

  it('reads what is committed, not what was left in the folder', async () => {
    await fs.mkdir(path.join(brain, 'brain'), { recursive: true });
    await fs.writeFile(
      path.join(brain, TEAM_PAUSE_FILE),
      JSON.stringify({ format: 1, paused: null }),
    );
    expect(await readTeamPause(git, brain)).toBeNull();
    await setTeamPause({ git, person: anna }, brain, {
      at: '2026-12-07T13:02:00.000Z',
      reason: null,
    });
    await fs.writeFile(
      path.join(brain, TEAM_PAUSE_FILE),
      JSON.stringify({ format: 1, paused: null }),
    );
    expect(await readTeamPause(git, brain)).not.toBeNull();
  });

  it('git failing is a pause too; only a file that is not in HEAD is no pause', async () => {
    const failing = {
      run: async () => {
        throw new Error('fatal: not a git repository');
      },
    };
    expect(await readTeamPause(failing, brain)).toEqual(UNREADABLE_PAUSE);
    const showFails = {
      run: async (_d: string, args: string[]) => {
        if (args.includes('ls-tree'))
          return `100644 blob ${'a'.repeat(40)}\t${TEAM_PAUSE_FILE}\n`;
        throw new Error('fatal: bad object');
      },
    };
    expect(await readTeamPause(showFails, brain)).toEqual(UNREADABLE_PAUSE);
    expect(await readTeamPause(git, brain)).toBeNull();
  });

  it('a file this Shellie cannot read still stops the bots', () => {
    expect(parseTeamPause(null)).toBeNull();
    expect(parseTeamPause('{"format":1,"paused":null}')).toBeNull();
    expect(parseTeamPause('{"format":2,"paused":{"who":"x"}}')).toEqual(
      UNREADABLE_PAUSE,
    );
    expect(parseTeamPause('not json')).toEqual(UNREADABLE_PAUSE);
  });

  it('two computers at once: a pause wins over a resume, the later of two pauses is kept', () => {
    const pause = (by: string, at: string) => ({
      format: 1,
      paused: { by, installId: by, at, reason: null },
    });
    const resumed = { format: 1, paused: null };
    const a = pause('Anna', '2026-12-07T13:02:00.000Z');
    const b = pause('Bram', '2026-12-07T13:05:00.000Z');
    expect(mergeTeamPauseJson(resumed, a)).toEqual(a);
    expect(mergeTeamPauseJson(a, resumed)).toEqual(a);
    expect(mergeTeamPauseJson(a, b)).toEqual(b);
    expect(mergeTeamPauseJson(b, a)).toEqual(b);
    expect(mergeTeamPauseJson(resumed, resumed)).toEqual(resumed);
    // A side from a newer Shellie counts as a pause here too.
    expect(mergeTeamPauseJson(resumed, { format: 2 })).toEqual({
      format: 1,
      paused: UNREADABLE_PAUSE,
    });
  });
});
