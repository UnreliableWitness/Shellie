import { describe, expect, it } from 'vitest';
import {
  connectionTracker,
  differs,
  isTrackerOf,
  trackerSentence,
} from './projectTracker';

const connection = (repository?: string) => ({
  provider: 'github' as const,
  organizationUrl: 'https://github.com/acme',
  project: 'x',
  github: {
    owner: 'acme',
    ownerKind: 'organization' as const,
    board: null,
    ...(repository && { repository }),
  },
});
const page = (repository?: string) => ({
  kind: 'github' as const,
  owner: 'Acme',
  board: null,
  ...(repository && { repository }),
});

describe('a tracker that names its repository', () => {
  it('fits only the project made from it', () => {
    expect(isTrackerOf(page('Kwito'), connection('kwito'))).toBe(true);
    expect(isTrackerOf(page('kwito'), connection('droog'))).toBe(false);
    expect(isTrackerOf(page('kwito'), connection())).toBe(false);
  });

  it('is no difference with a project that began with another repository', () => {
    const brain = connectionTracker(connection('web'))!.tracker;
    expect(differs(page('api'), brain)).toBe(false);
    expect(differs({ ...page('api'), owner: 'other' }, brain)).toBe(true);
  });

  it('without one, a page fits any project of its owner', () => {
    expect(isTrackerOf(page(), connection('kwito'))).toBe(true);
  });

  it('is said by its repository', () => {
    expect(trackerSentence(page('kwito'))).toBe('Acme/kwito on GitHub');
    expect(connectionTracker(connection('kwito'))?.words).toBe(
      'acme/kwito on GitHub',
    );
  });
});
