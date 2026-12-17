import { describe, expect, it } from 'vitest';
import type { Task } from '../../shared/types';
import { TrackerError } from '../trackers/TrackerError';
import { itemKeyOf } from './handlers';

const task = (project: string | null) =>
  ({
    workItem: { id: '4', project, url: '', title: '' },
  }) as unknown as Task;

describe('itemKeyOf', () => {
  it('uses the work item project, else the Azure DevOps connection project', () => {
    const ado = { provider: 'azure-devops', project: 'Shellie' } as const;
    expect(itemKeyOf(task('Other'), ado)).toEqual({ place: 'Other', id: 4 });
    expect(itemKeyOf(task(null), ado)).toEqual({ place: 'Shellie', id: 4 });
  });

  it('uses the repository of a GitHub issue', () => {
    const gh = { provider: 'github', project: 'ignored' } as const;
    expect(itemKeyOf(task('web'), gh)).toEqual({ place: 'web', id: 4 });
  });

  it('throws a TrackerError for a GitHub issue without a repository', () => {
    const gh = { provider: 'github', project: 'ignored' } as const;
    expect(() => itemKeyOf(task(null), gh)).toThrow(TrackerError);
    expect(() => itemKeyOf(task(null), gh)).toThrow(/no repository/);
  });
});
