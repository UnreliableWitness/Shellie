import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isInsideWorkspaces,
  localFilesFolder,
  projectSlug,
  repositoryFolder,
  taskFolderName,
  taskFolderPath,
  taskRepositoryFolderName,
} from './projectFolder';

const root = path.resolve('/data');
const repos = (project: string) =>
  path.join(root, 'workspaces', project, 'repos');

describe('localFilesFolder', () => {
  it('is beside repos, and takes slugs only', () => {
    expect(localFilesFolder(root, 'shop', 'api')).toBe(
      path.join(root, 'workspaces', 'shop', 'local', 'api'),
    );
    for (const bad of ['..', 'a/b', '', 'a..b'])
      expect(() => localFilesFolder(root, 'shop', bad)).toThrow();
    expect(() => localFilesFolder(root, '../x', 'api')).toThrow();
  });
});

describe('projectSlug', () => {
  it('makes a short, lower-case, Windows-safe slug', () => {
    expect(projectSlug('Webshop', new Set())).toBe('webshop');
    expect(projectSlug('Café Ölmühle: <Q4> "plan"?', new Set())).toBe(
      'cafe-olmuhle-q4-plan',
    );
    expect(projectSlug('a/b\\c|d*e', new Set())).toBe('a-b-c-d-e');
    expect(projectSlug('  ..trailing dots.. ', new Set())).toBe(
      'trailing-dots',
    );
  });

  it('keeps a long name short and never ends it with a dash or a dot', () => {
    const slug = projectSlug(
      'The very long name of a customer project that goes on and on',
      new Set(),
    );
    expect(slug.length).toBeLessThanOrEqual(24);
    expect(slug).toMatch(/^[a-z0-9][a-z0-9._-]*[a-z0-9]$/);
  });

  it('gives a name with nothing usable a fallback, and avoids the names Windows refuses', () => {
    expect(projectSlug('***', new Set())).toBe('project');
    expect(projectSlug('', new Set())).toBe('project');
    expect(projectSlug('CON', new Set())).toBe('con-1');
    expect(projectSlug('nul.txt', new Set())).toBe('nul-1.txt');
    expect(projectSlug('com1', new Set())).toBe('com1-1');
  });

  it('is unique against the slugs taken, in any casing', () => {
    expect(projectSlug('Webshop', new Set(['webshop']))).toBe('webshop-2');
    expect(projectSlug('Webshop', new Set(['WEBSHOP', 'webshop-2']))).toBe(
      'webshop-3',
    );
    const long = 'x'.repeat(40);
    const first = projectSlug(long, new Set());
    const second = projectSlug(long, new Set([first]));
    expect(second).not.toBe(first);
    expect(second.length).toBeLessThanOrEqual(24);
  });
});

describe('repositoryFolder', () => {
  it('is the repository own name under the project folder', () => {
    expect(
      repositoryFolder(root, 'webshop', 'github.com/contoso/api', new Set()),
    ).toBe(path.join(repos('webshop'), 'api'));
    expect(
      repositoryFolder(
        root,
        'webshop',
        'dev.azure.com/contoso/shop/web',
        new Set(),
      ),
    ).toBe(path.join(repos('webshop'), 'web'));
  });

  it('adds the owner on a clash, then a short hash', () => {
    expect(
      repositoryFolder(
        root,
        'webshop',
        'github.com/fabrikam/api',
        new Set(['api']),
      ),
    ).toBe(path.join(repos('webshop'), 'fabrikam-api'));
    const third = repositoryFolder(
      root,
      'webshop',
      'github.com/fabrikam/api',
      new Set(['API', 'fabrikam-api']),
    );
    expect(path.dirname(third)).toBe(repos('webshop'));
    expect(path.basename(third)).toMatch(/^api-[0-9a-f]{6}$/);
    // The same identity always gets the same hash.
    expect(
      repositoryFolder(
        root,
        'webshop',
        'github.com/fabrikam/api',
        new Set(['api', 'fabrikam-api']),
      ),
    ).toBe(third);
  });

  it('slugs an awkward repository name, and never takes a name Shellie uses beside a repository', () => {
    expect(
      path.basename(
        repositoryFolder(root, 'p', 'git.example.com/a/My Repo: v2', new Set()),
      ),
    ).toBe('my-repo-v2');
    expect(
      path.basename(
        repositoryFolder(root, 'p', 'git.example.com/a/aux', new Set()),
      ),
    ).toBe('aux-1');
    expect(
      path.basename(
        repositoryFolder(root, 'p', 'git.example.com/a/x.worktrees', new Set()),
      ),
    ).toBe('x-worktrees');
    expect(
      path.basename(
        repositoryFolder(
          root,
          'p',
          'git.example.com/a/x.fetching-1',
          new Set(),
        ),
      ),
    ).toBe('x-fetching-1');
  });

  it('never gives a name another repository uses for its temporary folder or its worktrees, however it is written', () => {
    const names = [
      'x.fetching-1',
      'x.fetching 1',
      'x.fetching:abc',
      'x.fetching\u20101',
      'x\uff0efetching-1',
      'x.fetching',
      'x.worktrees',
      'x\uff0eworktrees',
      'x.worktrees 1',
      'X.Fetching-0a1b2c3d',
    ];
    for (const n of names) {
      const own = path.basename(
        repositoryFolder(root, 'p', `git.example.com/a/${n}`, new Set()),
      );
      expect(own, n).not.toMatch(/\.(fetching|worktrees)/i);
      // With the owner, a number or the hash added on a clash, too.
      const clashing = new Set([own]);
      const withOwner = path.basename(
        repositoryFolder(
          root,
          'p',
          `git.example.com/a.fetching/${n}`,
          clashing,
        ),
      );
      expect(withOwner, n).not.toMatch(/\.(fetching|worktrees)/i);
      clashing.add(withOwner);
      const hashed = path.basename(
        repositoryFolder(
          root,
          'p',
          `git.example.com/a.fetching/${n}`,
          clashing,
        ),
      );
      expect(hashed, n).not.toMatch(/\.(fetching|worktrees)/i);
    }
  });

  it('refuses a project that is not a slug', () => {
    expect(() =>
      repositoryFolder(root, '../elsewhere', 'github.com/a/b', new Set()),
    ).toThrow();
    expect(() =>
      repositoryFolder(root, 'a/b', 'github.com/a/b', new Set()),
    ).toThrow();
    expect(() =>
      repositoryFolder(root, '', 'github.com/a/b', new Set()),
    ).toThrow();
  });
});

describe('isInsideWorkspaces', () => {
  it('is true only below the workspaces folder of the data folder', () => {
    expect(isInsideWorkspaces(root, path.join(repos('p'), 'api'))).toBe(true);
    expect(isInsideWorkspaces(root, path.join(root, 'workspaces'))).toBe(false);
    expect(isInsideWorkspaces(root, root)).toBe(false);
    expect(isInsideWorkspaces(root, path.join(root, 'brains', 'x'))).toBe(
      false,
    );
    expect(
      isInsideWorkspaces(root, path.join(root, 'workspaces', '..', 'x')),
    ).toBe(false);
    expect(isInsideWorkspaces(root, path.join(root, 'workspaces-x', 'a'))).toBe(
      false,
    );
    expect(isInsideWorkspaces(root, path.resolve('/elsewhere/repo'))).toBe(
      false,
    );
  });
});

describe('task folder names', () => {
  it('cuts a long work item slug to 20 without a dash at the end', () => {
    const name = taskFolderName(
      'fix-the-login-page-so-that-it-keeps-the-session-alive-after-a-reload',
      new Set(),
    );
    expect(name.length).toBeLessThanOrEqual(20);
    expect(name).not.toMatch(/[-._]$/);
    expect(name.startsWith('fix-the-login-page')).toBe(true);
    // 50 characters with a dash right at the cut.
    const dashed = taskFolderName(
      `${'a'.repeat(19)}-${'b'.repeat(30)}`,
      new Set(),
    );
    expect(dashed).toBe('a'.repeat(19));
  });

  it('turns a Windows reserved name into con-1', () => {
    expect(taskFolderName('con', new Set())).toBe('con-1');
    expect(taskRepositoryFolderName('NUL', new Set())).toBe('nul-1');
  });

  it('slugs accents', () => {
    expect(taskFolderName('Café Ünïcode', new Set())).toBe('cafe-unicode');
  });

  it('adds -2 to a name that slugs like one taken, in any casing', () => {
    expect(taskFolderName('Same name', new Set(['same-name']))).toBe(
      'same-name-2',
    );
    expect(taskFolderName('same name', new Set(['SAME-Name']))).toBe(
      'same-name-2',
    );
    expect(taskRepositoryFolderName('Web App', new Set(['web-app']))).toBe(
      'web-app-2',
    );
  });

  it('keeps the unique name within its limit', () => {
    const long = 'x'.repeat(40);
    const first = taskFolderName(long, new Set());
    const second = taskFolderName(long, new Set([first]));
    expect(first).toHaveLength(20);
    expect(second.length).toBeLessThanOrEqual(20);
    expect(second.endsWith('-2')).toBe(true);
    const repo = taskRepositoryFolderName(long, new Set());
    expect(repo).toHaveLength(24);
    expect(
      taskRepositoryFolderName(long, new Set([repo])).length,
    ).toBeLessThanOrEqual(24);
  });

  it('never makes a .fetching or .worktrees form', () => {
    expect(taskRepositoryFolderName('x.worktrees', new Set())).toBe(
      'x-worktrees',
    );
    expect(taskFolderName('x.fetching', new Set())).toBe('x-fetching');
  });

  it('has a fallback for an empty name', () => {
    expect(taskFolderName('???', new Set())).toBe('task');
    expect(taskRepositoryFolderName('???', new Set())).toBe('repository');
  });
});

describe('taskFolderPath', () => {
  it('is <root>/workspaces/<project>/tasks/<name>', () => {
    expect(taskFolderPath(root, 'webshop', 'fix-login')).toBe(
      path.join(root, 'workspaces', 'webshop', 'tasks', 'fix-login'),
    );
  });
  it('throws on a project or name that is not a plain slug', () => {
    expect(() => taskFolderPath(root, '..', 'x')).toThrow();
    expect(() => taskFolderPath(root, 'a..b', 'x')).toThrow();
    expect(() => taskFolderPath(root, 'webshop', '../x')).toThrow();
    expect(() => taskFolderPath(root, 'webshop', 'a/b')).toThrow();
  });
});
