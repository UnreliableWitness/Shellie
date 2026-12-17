import { describe, expect, it } from 'vitest';
import { findGit } from './gitBinary';

const only =
  (...paths: string[]) =>
  (p: string) =>
    paths.includes(p);

describe('findGit', () => {
  it('takes git from PATH first', () => {
    expect(
      findGit(
        { PATH: '/opt/bin:/usr/bin' },
        only('/usr/bin/git', '/opt/bin/git'),
        'darwin',
      ),
    ).toBe('/opt/bin/git');
  });

  it('on Windows, finds Git for Windows in Program Files when PATH lacks it', () => {
    expect(
      findGit(
        { Path: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' },
        only('C:\\Program Files\\Git\\cmd\\git.exe'),
        'win32',
      ),
    ).toBe('C:\\Program Files\\Git\\cmd\\git.exe');
  });

  it('on Windows, finds a per-user install under LocalAppData', () => {
    expect(
      findGit(
        { Path: '', LOCALAPPDATA: 'C:\\Users\\s\\AppData\\Local' },
        only('C:\\Users\\s\\AppData\\Local\\Programs\\Git\\cmd\\git.exe'),
        'win32',
      ),
    ).toBe('C:\\Users\\s\\AppData\\Local\\Programs\\Git\\cmd\\git.exe');
  });

  it('is null when git is nowhere', () => {
    expect(findGit({ Path: 'C:\\Windows' }, only(), 'win32')).toBeNull();
    expect(findGit({ PATH: '/usr/bin' }, only(), 'darwin')).toBeNull();
  });
});
