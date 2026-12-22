import { describe, expect, it } from 'vitest';
import { taskRepositoriesSection } from './taskRepositories';

const page = (address: string) =>
  `---\ntitle: Repo\ntype: shellieRepository\naddress: ${address}\n---\n# Repo\n`;

describe('taskRepositoriesSection', () => {
  const pages = new Map([
    [
      'wiki/shellie-repo-harbor-api.md',
      page('https://github.com/acme/harbor-api'),
    ],
  ]);
  it('names a repository by the brain’s page path when the brain has one', () => {
    const text = taskRepositoriesSection(
      [{ name: 'harbor-api', remoteUrl: 'git@github.com:acme/harbor-api.git' }],
      pages,
    );
    expect(text).toContain('livesInRepository');
    expect(text).toContain('- harbor-api: [wiki/shellie-repo-harbor-api.md]');
  });
  it('names a repository without a page as it is, saying there is no page', () => {
    const text = taskRepositoriesSection(
      [{ name: 'tools', remoteUrl: null }],
      pages,
    );
    expect(text).toContain('- tools: no repository page in this brain');
  });
  it('is empty for a task with no repositories', () => {
    expect(taskRepositoriesSection([], pages)).toBe('');
  });
});
