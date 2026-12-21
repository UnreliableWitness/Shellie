import { describe, expect, it } from 'vitest';
import {
  draftOfSettings,
  relaySettings,
  sameSettings,
  settingsOfDraft,
} from './settingsDraft';

describe('settingsDraft', () => {
  it('goes there and back without changing a command', () => {
    const s = {
      setupCommands: ['  npm ci  ', 'a\nb'],
      runCommands: { dev: ' npm run dev' },
      agentPackages: false as const,
    };
    expect(settingsOfDraft(draftOfSettings(s))).toEqual({
      ok: true,
      settings: s,
    });
    expect(settingsOfDraft(draftOfSettings(null))).toEqual({
      ok: true,
      settings: {},
    });
  });

  it('leaves out empty rows and empty branches, and keeps an empty list as "none"', () => {
    expect(
      settingsOfDraft({
        baseBranch: ' ',
        setupCommands: [' '],
        runCommands: [{ name: '', command: '' }],
      }),
    ).toEqual({ ok: true, settings: { setupCommands: [], runCommands: {} } });
  });

  it('names what is wrong with a run command', () => {
    expect(
      settingsOfDraft({ runCommands: [{ name: '', command: 'x' }] }),
    ).toMatchObject({ ok: false });
    expect(
      settingsOfDraft({
        runCommands: [
          { name: 'dev', command: 'x' },
          { name: 'dev ', command: 'y' },
        ],
      }),
    ).toEqual({
      ok: false,
      problem: 'Two run commands are named dev. Give each its own name.',
    });
  });

  it('compares setup in order and runs in any order', () => {
    expect(
      sameSettings(
        { runCommands: { a: '1', b: '2' } },
        { runCommands: { b: '2', a: '1' } },
      ),
    ).toBe(true);
    expect(
      sameSettings(
        { setupCommands: ['a', 'b'] },
        { setupCommands: ['b', 'a'] },
      ),
    ).toBe(false);
  });

  it('Load again keeps the person’s changes and takes the rest from the page', () => {
    expect(
      relaySettings(
        { baseBranch: 'main', runCommands: { a: '1', b: '2' } },
        { baseBranch: 'develop', runCommands: { a: '9' } },
        {
          baseBranch: 'next',
          setupCommands: ['npm ci'],
          runCommands: { a: '1', b: '2', c: '3' },
        },
      ),
    ).toEqual({
      baseBranch: 'develop',
      setupCommands: ['npm ci'],
      runCommands: { a: '9', c: '3' },
    });
  });
});
