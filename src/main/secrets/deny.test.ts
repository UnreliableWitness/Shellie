import { describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  denyRulesFor,
  denyTargets,
  editDenyRulesFor,
  folderDenyRules,
  inWorktree,
  opencodeEditPermission,
  opencodePermission,
  taskFolderCopyDenyRules,
  taskFolderCopyTargets,
} from './deny';

describe('taskFolderCopy rules read an entry as the copy does', () => {
  it('drops empty and dot parts anywhere in it', () => {
    const entry = [{ path: './conf//./a.json/', dir: false }];
    expect(taskFolderCopyTargets('/t', entry)).toEqual(['/t/*/conf/a.json']);
    expect(taskFolderCopyDenyRules('/t', entry)[0]).toBe(
      'Read(//t/*/conf/a.json)',
    );
  });
});

describe('folderDenyRules', () => {
  it('keeps Claude from everything in a folder, also printed', () => {
    expect(folderDenyRules('/data/My App/local')).toEqual([
      'Read(//data/My App/local/**)',
      'Bash(cat "/data/My App/local/*":*)',
      'Bash(type "/data/My App/local/*":*)',
      'Bash(Get-Content "/data/My App/local/*":*)',
    ]);
    expect(folderDenyRules('C:\\d\\local')[0]).toBe('Read(//c/d/local/**)');
  });
});

describe('denyTargets', () => {
  it('lists untracked files once, each secrets folder as a glob, and skips tracked files', () => {
    expect(
      denyTargets({
        files: [
          { path: '.env', tracked: false },
          { path: '.env', tracked: false },
          { path: 'api/appsettings.json', tracked: true },
          {
            path: '/home/u/.microsoft/usersecrets/x/secrets.json',
            tracked: false,
          },
        ],
        secretDirs: ['secrets'],
      }),
    ).toEqual([
      '.env',
      '/home/u/.microsoft/usersecrets/x/secrets.json',
      'secrets/**',
    ]);
  });
});

describe('denyRulesFor', () => {
  it('denies reads and the three print commands for a relative path', () => {
    expect(denyRulesFor(['.env'])).toEqual([
      'Read(./.env)',
      'Bash(cat .env:*)',
      'Bash(type .env:*)',
      'Bash(Get-Content .env:*)',
    ]);
  });
  it('quotes paths with spaces in the commands', () => {
    expect(denyRulesFor(['secrets/a b.json'])).toContain(
      'Bash(cat "secrets/a b.json":*)',
    );
    expect(denyRulesFor(['secrets/a b.json'])).toContain(
      'Read(./secrets/a b.json)',
    );
  });
  it('uses // for an absolute path, with a Windows drive as /c', () => {
    expect(denyRulesFor(['/w/other/.env'])[0]).toBe('Read(//w/other/.env)');
    expect(denyRulesFor(['C:\\w\\other\\.env'])[0]).toBe(
      'Read(//c/w/other/.env)',
    );
  });
  it('escapes gitignore characters in Read paths only', () => {
    expect(denyRulesFor(['secrets/[prod].json'])).toEqual([
      'Read(./secrets/\\[prod\\].json)',
      'Bash(cat secrets/[prod].json:*)',
      'Bash(type secrets/[prod].json:*)',
      'Bash(Get-Content secrets/[prod].json:*)',
    ]);
    expect(denyRulesFor(['a*?!#.env'])[0]).toBe('Read(./a\\*\\?\\!\\#.env)');
    expect(denyRulesFor([' x '])[0]).toBe('Read(./\\ x\\ )');
  });
  it('a folder glob is a Read rule only', () => {
    expect(denyRulesFor(['secrets/**'])).toEqual(['Read(./secrets/**)']);
  });
  it('is empty without paths', () => {
    expect(denyRulesFor([])).toEqual([]);
  });
});

describe('opencodePermission', () => {
  it('denies read and the print commands per path', () => {
    expect(opencodePermission(['.env', 'a b/.env'])).toEqual({
      read: { '.env': 'deny', 'a b/.env': 'deny' },
      bash: {
        'cat .env*': 'deny',
        'type .env*': 'deny',
        'Get-Content .env*': 'deny',
        'cat "a b/.env"*': 'deny',
        'type "a b/.env"*': 'deny',
        'Get-Content "a b/.env"*': 'deny',
      },
    });
  });
  it('keeps a folder glob for read and leaves it out of bash', () => {
    expect(opencodePermission(['secrets/**'])).toEqual({
      read: { 'secrets/**': 'deny' },
      bash: {},
    });
  });
});

describe('inWorktree', () => {
  it('joins a relative target onto the worktree and leaves an absolute one alone', () => {
    expect(inWorktree('/w/x', '.env', path.posix)).toBe('/w/x/.env');
    expect(inWorktree('/w/x', '/u/secrets.json', path.posix)).toBe(
      '/u/secrets.json',
    );
  });

  it('keeps a Windows folder glob on forward slashes, so Claude and OpenCode see a glob', () => {
    const g = inWorktree('C:\\w\\extra', 'secrets/**', path.win32);
    expect(g).toBe('C:/w/extra/secrets/**');
    expect(denyRulesFor([g])).toEqual(['Read(//c/w/extra/secrets/**)']);
    expect(opencodePermission([g])).toEqual({
      read: { 'C:/w/extra/secrets/**': 'deny' },
      bash: {},
    });
    expect(inWorktree('C:\\w\\extra', '.env', path.win32)).toBe(
      'C:\\w\\extra\\.env',
    );
  });

  it('reads a backslash glob too', () => {
    expect(denyRulesFor(['C:\\w\\secrets\\**'])).toEqual([
      'Read(//c/w/secrets/**)',
    ]);
  });
});

describe('editDenyRulesFor', () => {
  it('denies Edit under each folder, a Windows drive as /c', () => {
    expect(editDenyRulesFor(['C:\\data\\workspaces\\p\\repos'])).toEqual([
      'Edit(//c/data/workspaces/p/repos/**)',
    ]);
    expect(editDenyRulesFor(['/data/w/p/repos', '/home/me/api'])).toEqual([
      'Edit(//data/w/p/repos/**)',
      'Edit(//home/me/api/**)',
    ]);
  });
  it('escapes a folder name as denyRulesFor does, and drops a trailing separator', () => {
    expect(editDenyRulesFor(['/home/me/my api/[old]/'])).toEqual([
      'Edit(//home/me/my api/\\[old\\]/**)',
    ]);
    expect(denyRulesFor(['/home/me/my api/[old]/**'])).toEqual([
      'Read(//home/me/my api/\\[old\\]/**)',
    ]);
  });
  it('is empty without folders', () => {
    expect(editDenyRulesFor([])).toEqual([]);
  });
});

describe('opencodeEditPermission', () => {
  it('denies each folder as an absolute glob on forward slashes', () => {
    expect(
      opencodeEditPermission([
        'C:\\data\\workspaces\\p\\repos',
        '/home/me/api/',
      ]),
    ).toEqual({
      'C:/data/workspaces/p/repos/**': 'deny',
      '/home/me/api/**': 'deny',
    });
  });
});

describe('taskFolderCopy', () => {
  const entries = [
    { path: '.env', dir: false },
    { path: './config/local/', dir: true },
    { path: 'a[1].json', dir: false },
  ];

  it('gives Claude a Read rule per entry in any folder of the task folder, a directory as /**', () => {
    expect(taskFolderCopyDenyRules('/w/tasks/t 1', entries)).toEqual([
      'Read(//w/tasks/t 1/*/.env)',
      'Bash(cat "/w/tasks/t 1/*/.env":*)',
      'Bash(type "/w/tasks/t 1/*/.env":*)',
      'Bash(Get-Content "/w/tasks/t 1/*/.env":*)',
      'Read(//w/tasks/t 1/*/config/local/**)',
      'Read(//w/tasks/t 1/*/a\\[1\\].json)',
      'Bash(cat "/w/tasks/t 1/*/a[1].json":*)',
      'Bash(type "/w/tasks/t 1/*/a[1].json":*)',
      'Bash(Get-Content "/w/tasks/t 1/*/a[1].json":*)',
    ]);
    expect(taskFolderCopyDenyRules('C:\\w\\tasks\\t', entries)[0]).toBe(
      'Read(//c/w/tasks/t/*/.env)',
    );
  });

  it('gives OpenCode the same paths as read patterns on forward slashes', () => {
    expect(taskFolderCopyTargets('C:\\w\\tasks\\t\\', entries)).toEqual([
      'C:/w/tasks/t/*/.env',
      'C:/w/tasks/t/*/config/local/**',
      'C:/w/tasks/t/*/a[1].json',
    ]);
  });

  it('skips an entry that leaves the worktree', () => {
    const odd = [
      { path: '../x', dir: false },
      { path: '/etc/passwd', dir: false },
      { path: '', dir: false },
    ];
    expect(taskFolderCopyTargets('/w/t', odd)).toEqual([]);
    expect(taskFolderCopyDenyRules('/w/t', odd)).toEqual([]);
  });
});
