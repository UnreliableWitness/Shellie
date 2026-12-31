import { describe, expect, it } from 'vitest';
import { GitError } from '../services/GitClient';
import { PrivateMessageError, withoutPrivate } from './privateMessage';

const PUBLIC = 'A Teams folder call failed.';
const failed = (message: string) => new PrivateMessageError(message, PUBLIC);

describe('withoutPrivate', () => {
  it('leaves a report that only starts as a private message does', () => {
    const disk = (p: string) =>
      `ENOENT: no such file or directory, open '${p}'`;
    failed(disk('/teams/Steering/brain.json'));
    expect(withoutPrivate(disk('/teams/Steering/brain.json'))).toBe(PUBLIC);
    expect(withoutPrivate(disk('/app/settings.json'))).toBe(
      disk('/app/settings.json'),
    );

    const git = (p: string) =>
      new GitError(['-c', 'core.quotePath=false', 'show', p], 'bad', 128)
        .message;
    failed(git('HEAD:wiki/steering.md'));
    expect(withoutPrivate(git('HEAD:wiki/steering.md'))).toBe(PUBLIC);
    expect(withoutPrivate(git('HEAD:package.json'))).toBe(
      git('HEAD:package.json'),
    );

    failed("Cannot read properties of undefined (reading 'steering')");
    const other = "Cannot read properties of undefined (reading 'id')";
    expect(withoutPrivate(`TypeError: ${other}\n    at x (a.js:1:2)`)).toBe(
      `TypeError: ${other}\n    at x (a.js:1:2)`,
    );
  });

  it('replaces the whole message, with whatever stands around it', () => {
    const said = 'The folder of Steering is open elsewhere\nAsk Robin for it';
    failed(said);
    expect(
      withoutPrivate(
        `Error invoking remote method 'brain:teams:open': Error: ${said}`,
      ),
    ).toBe(`Error invoking remote method 'brain:teams:open': Error: ${PUBLIC}`);
    expect(withoutPrivate(`${said}\nTry again.`)).toBe(`${PUBLIC}\nTry again.`);
    expect(withoutPrivate(`Error: ${said}\n    at x (a.js:1:2)`)).toBe(
      `Error: ${PUBLIC}\n    at x (a.js:1:2)`,
    );
  });

  it('replaces one that was cut, with or without a sign of it', () => {
    const said = 'The folder of Steering is held by Robin\nAsk them for it';
    failed(said);
    for (const cut of [
      said.slice(0, 32),
      `${said.slice(0, 32)}…`,
      `${said.slice(0, 32)} …`,
      // Only its first line.
      said.split('\n')[0],
    ]) {
      expect(withoutPrivate(`Not opened: ${cut}`)).toBe(
        `Not opened: ${PUBLIC}`,
      );
      expect(withoutPrivate(`Error: ${cut}\n    at x (a.js:1:2)`)).toBe(
        `Error: ${PUBLIC}\n    at x (a.js:1:2)`,
      );
    }
    // Too little to know it by.
    expect(withoutPrivate('The folder of')).toBe('The folder of');
  });

  it('replaces the longer of two that start alike as a whole', () => {
    failed('The space could not be read');
    failed('The space could not be read: Steering committee');
    expect(
      withoutPrivate('The space could not be read: Steering committee'),
    ).toBe(PUBLIC);
  });

  it('takes a short one only at the end of a text', () => {
    failed('Not found');
    expect(withoutPrivate('Error: Not found')).toBe(`Error: ${PUBLIC}`);
    expect(withoutPrivate('Not found in the list of 3')).toBe(
      'Not found in the list of 3',
    );
  });
});
