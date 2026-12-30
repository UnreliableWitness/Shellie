import { describe, expect, it } from 'vitest';
import type { BrainSourceRow } from '../../../shared/brain';
import { brainJob } from '../../test-helpers/brainFixture';
import { badgeCount, waitingSources } from './waiting';

const src = (path: string, captured = false): BrainSourceRow => ({
  path,
  type: 'note',
  ingestedAt: '2026-11-01T09:00:00.000Z',
  captured,
  original: null,
  contents: null,
  note: null,
});
const job = (status: Parameters<typeof brainJob>[0] = {}) =>
  brainJob({ source: 'sources/a.md', ...status });

describe('waitingSources', () => {
  it('keeps uncaptured sources outside the wiki mirror, the Azure files and the record of ways', () => {
    const out = waitingSources([
      src('sources/a.md'),
      src('sources/b.md', true),
      src('sources/wiki/Home.md'),
      src('sources/azure/prod/notes.md'),
      src('sources/ways/notes.md'),
      src('sources/way-uses/notes.md'),
    ]);
    expect(out.map((s) => s.path)).toEqual(['sources/a.md']);
  });
});

describe('badgeCount', () => {
  it('leaves out an answer whose settle has not run yet', () => {
    const sources = [src('sources/a.md'), src('sources/answer.md')];
    expect(badgeCount(sources, [], ['sources/answer.md'])).toBe(1);
  });

  it('counts waiting sources with no queued or running job', () => {
    const sources = [src('sources/a.md'), src('sources/b.md')];
    const jobs = [job({ status: 'running' })];
    expect(badgeCount(sources, jobs)).toBe(1);
  });

  it('does not count a retried source whose newest job is queued', () => {
    const jobs = [
      job({ id: '2', status: 'queued' }),
      job({ id: '1', status: 'failed' }),
    ];
    expect(badgeCount([src('sources/a.md')], jobs)).toBe(0);
  });

  it('does not count a queued job', () => {
    const jobs = [job({ status: 'queued' })];
    expect(badgeCount([src('sources/a.md')], jobs)).toBe(0);
  });

  it('does not count a source whose capture the cap paused', () => {
    expect(badgeCount([src('sources/a.md')], [job({ status: 'paused' })])).toBe(
      0,
    );
  });

  it('ignores a failed lint job', () => {
    const jobs = [job({ status: 'failed', kind: 'lint', source: null })];
    expect(badgeCount([src('sources/a.md')], jobs)).toBe(1);
  });

  it('is 0 when nothing waits', () => {
    expect(badgeCount([src('sources/a.md', true)], [])).toBe(0);
  });
});
