import { describe, expect, it } from 'vitest';
import { darwinPlatform } from '../platform/darwin';
import { windowsPlatform } from '../platform/windows';
import { mergedPath, refreshPath } from './refreshPath';

const win = windowsPlatform({}, { which: () => null });
const mac = darwinPlatform({ SHELL: '/bin/zsh' });

describe('mergedPath', () => {
  it('expands %VAR% from the given env, and leaves unknown ones as written', () => {
    expect(
      mergedPath('C:\\Windows', '%USERPROFILE%\\bin;%NOPE%\\x', '', {
        USERPROFILE: 'C:\\Users\\me',
      }),
    ).toBe('C:\\Windows;C:\\Users\\me\\bin;%NOPE%\\x');
  });
  it('compares without case and without a trailing backslash', () => {
    expect(
      mergedPath('C:\\Tools\\', 'c:\\tools;C:\\Other', 'C:\\TOOLS', {}),
    ).toBe('C:\\Tools\\;C:\\Other');
  });
  it('adds no empty entry for a trailing semicolon', () => {
    expect(mergedPath('C:\\A;', ';C:\\B;', 'C:\\C;', {})).toBe(
      'C:\\A;C:\\B;C:\\C',
    );
  });
  it('keeps entries only in current at the end', () => {
    expect(mergedPath('C:\\A', 'C:\\B', 'C:\\Own;C:\\A', {})).toBe(
      'C:\\A;C:\\B;C:\\Own',
    );
  });
});

describe('Windows pathProbe', () => {
  it('reads both registry values unexpanded, split by ---', () => {
    const line = win.pathProbe?.().args.at(-1) ?? '';
    expect(line).toContain('DoNotExpandEnvironmentNames');
    expect(line).toContain(
      'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
    );
    expect(line).toContain('HKCU:\\Environment');
    expect(line.indexOf('HKLM')).toBeLessThan(line.indexOf("'---'"));
    expect(line.indexOf("'---'")).toBeLessThan(line.indexOf('HKCU'));
  });
  it('is absent on macOS', () => {
    expect(mac.pathProbe).toBeUndefined();
  });
});

describe('refreshPath', () => {
  const ok = (stdout: string) => async () => ({ code: 0, stdout });
  it('writes the merged PATH to the key that exists', async () => {
    const env: NodeJS.ProcessEnv = { Path: 'C:\\Own', USERPROFILE: 'C:\\U' };
    const done = await refreshPath(
      win,
      ok('C:\\M\r\n---\r\n%USERPROFILE%\\bin\r\n'),
      env,
    );
    expect(done).toBe(true);
    expect(env.Path).toBe('C:\\M;C:\\U\\bin;C:\\Own');
    expect(env.PATH).toBeUndefined();
  });
  it('writes both spellings when both exist', async () => {
    const env: NodeJS.ProcessEnv = { Path: 'C:\\Own', PATH: 'C:\\Own' };
    await refreshPath(win, ok('C:\\M\n---\nC:\\U'), env);
    expect(env.Path).toBe('C:\\M;C:\\U;C:\\Own');
    expect(env.PATH).toBe(env.Path);
  });
  it('returns false and changes nothing on macOS', async () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    expect(await refreshPath(mac, ok('x\n---\ny'), env)).toBe(false);
    expect(env).toEqual({ PATH: '/usr/bin' });
  });
  it('changes nothing when the probe fails, times out or is garbled', async () => {
    for (const run of [
      async () => ({ code: 1, stdout: 'C:\\M\n---\nC:\\U' }),
      async () => ({ code: -1, stdout: '' }),
      async () => {
        throw new Error('spawn');
      },
      ok('no separator'),
      ok('\n---\n'),
    ]) {
      const env: NodeJS.ProcessEnv = { Path: 'C:\\Own' };
      expect(await refreshPath(win, run, env)).toBe(false);
      expect(env).toEqual({ Path: 'C:\\Own' });
    }
  });
});
