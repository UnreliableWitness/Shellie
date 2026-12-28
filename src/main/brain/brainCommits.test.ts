import { describe, expect, it } from 'vitest';
import type { BrainJob } from '../../shared/brain';
import {
  AZURE_CONFIG_MESSAGE,
  AZURE_MESSAGE,
  DECISION_KEPT_MESSAGE,
  isPersonFree,
  ONTOLOGY_RECORD_MESSAGE,
  jobSubject,
  jobTarget,
  jobTargetOpts,
  parseJobSubject,
  WAY_ADDED_MESSAGE,
  WAY_CHANGED_MESSAGE,
  WAY_SET_MESSAGE,
  WAYS_LEARNED_MESSAGE,
  WAYS_USED_MESSAGE,
} from './brainCommits';

const job = (o: Partial<BrainJob>) =>
  ({ kind: 'sync', source: null, ...o }) as BrainJob;

describe('job subjects', () => {
  it('names the source, target or conflict id, and reads it back to queue the same job', () => {
    const cases = [
      job({ kind: 'capture', source: 'sources/a.md' }),
      job({ kind: 'write', target: 'chapter:Orders' }),
      job({ kind: 'settle', conflict: 'c1' }),
      job({ kind: 'lint' }),
    ];
    expect(cases.map(jobSubject)).toEqual([
      'Brain: capture sources/a.md',
      'Brain: write chapter:Orders',
      'Brain: settle c1',
      'Brain: lint',
    ]);
    for (const j of cases) {
      const ref = parseJobSubject(jobSubject(j));
      expect(ref).toEqual({
        kind: j.kind,
        source: j.source,
        target: jobTarget(j),
      });
      expect(jobTargetOpts(j.kind, ref?.target ?? null)).toEqual({
        ...(j.target ? { target: j.target } : {}),
        ...(j.conflict ? { conflict: j.conflict } : {}),
      });
    }
  });

  it('gives no target options without a target or for a source job', () => {
    expect(jobTargetOpts('write', null)).toEqual({});
    expect(jobTargetOpts('capture', 'x')).toEqual({});
  });
});

describe('a decision a person kept', () => {
  it('is their text, which a clash must not lose, and no job', () => {
    expect(isPersonFree(DECISION_KEPT_MESSAGE)).toBe(false);
    expect(parseJobSubject(DECISION_KEPT_MESSAGE)).toBeNull();
  });
});

describe('dream commits', () => {
  it('are person-free and not jobs', () => {
    const s = 'Brain: dream: Invoices are rounded per line';
    expect(isPersonFree(s)).toBe(true);
    expect(parseJobSubject(s)).toBeNull();
  });

  it("an Azure read is Shellie's own commit, not a hand edit", () => {
    expect(isPersonFree(AZURE_MESSAGE)).toBe(true);
    expect(isPersonFree(AZURE_CONFIG_MESSAGE)).toBe(true);
    expect(parseJobSubject(AZURE_MESSAGE)).toBeNull();
  });

  it('ways of working are no job to run again; only what a person changed of them is a person’s text', () => {
    expect(jobSubject(job({ kind: 'ways' }))).toBe(WAYS_LEARNED_MESSAGE);
    for (const s of [
      WAYS_LEARNED_MESSAGE,
      WAYS_USED_MESSAGE,
      WAY_SET_MESSAGE,
      WAY_ADDED_MESSAGE,
      WAY_CHANGED_MESSAGE,
    ]) {
      expect(parseJobSubject(s)).toBeNull();
      expect(isPersonFree(s)).toBe(
        s === WAYS_LEARNED_MESSAGE || s === WAYS_USED_MESSAGE,
      );
    }
  });

  it('a tidy taken back is no hand edit: a clash on sync makes no note of it', () => {
    expect(isPersonFree('Brain: tidy taken back')).toBe(true);
  });

  it('a tidy is a job like any other: its subject is read back', () => {
    expect(jobSubject(job({ kind: 'tidy' }))).toBe('Brain: tidy');
    expect(parseJobSubject('Brain: tidy')).toEqual({
      kind: 'tidy',
      source: null,
      target: null,
    });
    // The take back's own commit is no job to run again.
    expect(parseJobSubject('Brain: tidy taken back')).toBeNull();
  });

  it('an ontology job has its own subject: Shellie’s own commit, never run again after a clash', () => {
    const propose = jobSubject(job({ kind: 'ontology', target: 'propose' }));
    const apply = jobSubject(
      job({
        kind: 'ontology',
        target: 'apply',
        input: '["wiki/a.md","wiki/b.md"]',
      }),
    );
    expect(propose).toBe('Brain: ontology proposal');
    expect(apply).toBe('Brain: ontology apply (2 pages)');
    expect(
      jobSubject(
        job({ kind: 'ontology', target: 'apply', input: '["wiki/a.md"]' }),
      ),
    ).toBe('Brain: ontology apply (1 page)');
    for (const s of [propose, apply, ONTOLOGY_RECORD_MESSAGE]) {
      expect(parseJobSubject(s)).toBeNull();
      expect(isPersonFree(s)).toBe(true);
    }
  });
});
