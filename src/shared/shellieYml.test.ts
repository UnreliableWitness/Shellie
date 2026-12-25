import { describe, expect, it } from 'vitest';
import { pageSettingsOfYml } from './shellieYml';

describe('pageSettingsOfYml', () => {
  it('gives the fields the file sets, as the page holds them, and no default', () => {
    expect(
      pageSettingsOfYml({
        base: 'develop',
        setup: 'npm ci',
        run: { dev: 'npm run dev' },
        apm: false,
        review: { collapse: ['gen/**'] },
      }),
    ).toEqual({
      baseBranch: 'develop',
      setupCommands: ['npm ci'],
      runCommands: { dev: 'npm run dev' },
      agentPackages: false,
      reviewCollapse: ['gen/**'],
    });
    expect(pageSettingsOfYml(null)).toEqual({});
  });

  it('is null for a file that is not valid', () => {
    expect(pageSettingsOfYml({ setup: 3 })).toBeNull();
    expect(pageSettingsOfYml({ nope: true })).toBeNull();
  });
});
