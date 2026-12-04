import { describe, expect, it } from 'vitest';
import { hostFiles } from './endpoint';

describe('hostFiles', () => {
  it('names the socket, token and pid per version and flavour', () => {
    const a = hostFiles('/u/data', {
      version: 1,
      dev: false,
      platform: 'darwin',
    });
    expect(a.dir).toBe('/u/data/terminal-host');
    expect(a.address).toBe('/u/data/terminal-host/v1.sock');
    expect(a.token).toBe('/u/data/terminal-host/v1.token');
    expect(a.pid).toBe('/u/data/terminal-host/v1.pid');
    expect(a.spool).toBe('/u/data/terminal-host/otlp-spool');
    const b = hostFiles('/u/data', {
      version: 2,
      dev: true,
      platform: 'darwin',
    });
    expect(b.address).toBe('/u/data/terminal-host/v2-dev.sock');
    expect(b.token).toBe('/u/data/terminal-host/v2-dev.token');
    expect(b.pid).toBe('/u/data/terminal-host/v2-dev.pid');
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
