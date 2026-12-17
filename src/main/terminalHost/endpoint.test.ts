import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hostFiles, terminalHostRoot } from './endpoint';

describe('hostFiles', () => {
  it('names the socket, token and pid per version and flavour', () => {
    const a = hostFiles('/u/data', {
      version: 1,
      dev: false,
      platform: 'darwin',
    });
    expect(a.dir).toBe(path.join('/u/data', 'terminal-host'));
    expect(a.address).toBe(path.join('/u/data', 'terminal-host', 'v1.sock'));
    expect(a.token).toBe(path.join('/u/data', 'terminal-host', 'v1.token'));
    expect(a.pid).toBe(path.join('/u/data', 'terminal-host', 'v1.pid'));
    expect(a.spool).toBe(path.join('/u/data', 'terminal-host', 'otlp-spool'));
    const b = hostFiles('/u/data', {
      version: 2,
      dev: true,
      platform: 'darwin',
    });
    expect(b.address).toBe(
      path.join('/u/data', 'terminal-host', 'v2-dev.sock'),
    );
    expect(b.token).toBe(path.join('/u/data', 'terminal-host', 'v2-dev.token'));
    expect(b.pid).toBe(path.join('/u/data', 'terminal-host', 'v2-dev.pid'));
  });

  it('uses a pipe name on win32 that does not contain the user data path', () => {
    const f = hostFiles('C:\\Users\\me\\AppData\\Roaming\\Shellie', {
      version: 1,
      dev: true,
      platform: 'win32',
    });
    expect(f.address).toMatch(
      /^\\\\\.\\pipe\\shellie-terminal-host-[0-9a-f]{12}-v1-dev$/,
    );
    expect(f.address).not.toContain('Users');
    expect(f.token).toContain('v1-dev.token');
  });
});

describe('terminalHostRoot', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' };
  const roaming = 'C:\\Users\\me\\AppData\\Roaming\\Shellie';

  it("puts a packaged Windows app's host folder in local app data, not the roaming profile", () => {
    expect(
      terminalHostRoot({
        userData: roaming,
        platform: 'win32',
        packaged: true,
        env,
      }),
    ).toBe('C:\\Users\\me\\AppData\\Local\\Shellie\\terminal-host');
  });

  it('keeps it in user data everywhere else', () => {
    expect(
      terminalHostRoot({
        userData: '/u/data',
        platform: 'darwin',
        packaged: true,
        env,
      }),
    ).toBe(path.join('/u/data', 'terminal-host'));
    // A dev app on Windows (its own user data, maybe SHELLIE_USER_DATA).
    expect(
      terminalHostRoot({
        userData: roaming,
        platform: 'win32',
        packaged: false,
        env,
      }),
    ).toBe(path.join(roaming, 'terminal-host'));
    // No local app data known: user data.
    expect(
      terminalHostRoot({
        userData: roaming,
        platform: 'win32',
        packaged: true,
        env: {},
      }),
    ).toBe(path.join(roaming, 'terminal-host'));
  });

  it('hostFiles keeps the pipe name from user data when the folder moves', () => {
    const o = { version: 1, dev: false, platform: 'win32' as const };
    const dir = terminalHostRoot({
      userData: roaming,
      platform: 'win32',
      packaged: true,
      env,
    });
    const moved = hostFiles(roaming, { ...o, dir });
    expect(moved.dir).toBe(dir);
    expect(moved.token).toBe(path.join(dir, 'v1.token'));
    expect(moved.spool).toBe(path.join(dir, 'otlp-spool'));
    expect(moved.address).toBe(hostFiles(roaming, o).address);
  });
});
