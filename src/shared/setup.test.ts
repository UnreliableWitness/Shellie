import { describe, expect, it } from 'vitest';
import {
  isProblem,
  summarize,
  withNeeded,
  type SetupCheck,
  type SetupState,
} from './setup';

const report = (states: Record<string, SetupState>) => {
  const checks: SetupCheck[] = withNeeded(
    Object.entries(states).map(([id, state]) => ({
      id: id as SetupCheck['id'],
      state,
      detail: null,
    })),
  );
  return { checkedAt: '2026-12-12T00:00:00.000Z', checks };
};

const base = {
  git: 'ok',
  'git-identity': 'ok',
  claude: 'ok',
  copilot: 'missing',
  opencode: 'missing',
  node: 'ok',
} as const;

describe('isProblem', () => {
  it('counts missing, signed-out and refused only', () => {
    expect(isProblem('missing')).toBe(true);
    expect(isProblem('signed-out')).toBe(true);
    expect(isProblem('refused')).toBe(true);
    expect(isProblem('ok')).toBe(false);
    expect(isProblem('unknown')).toBe(false);
    expect(isProblem('unreachable')).toBe(false);
  });
});

describe('summarize', () => {
  it('is ok when everything needed is ok', () => {
    expect(summarize(report({ ...base }))).toEqual({ kind: 'ok' });
  });

  it('asks to fix git when it is missing', () => {
    expect(summarize(report({ ...base, git: 'missing' }))).toEqual({
      kind: 'fix',
      ids: ['git'],
    });
  });

  it('asks for claude when no agent is installed', () => {
    expect(summarize(report({ ...base, claude: 'missing' }))).toEqual({
      kind: 'fix',
      ids: ['claude'],
    });
  });

  it('is ok when claude is signed out but opencode is ok', () => {
    expect(
      summarize(report({ ...base, claude: 'signed-out', opencode: 'ok' })),
    ).toEqual({ kind: 'ok' });
  });

  it('asks for claude when it is signed out and the others are missing', () => {
    expect(summarize(report({ ...base, claude: 'signed-out' }))).toEqual({
      kind: 'fix',
      ids: ['claude'],
    });
  });

  it('is optional when only node is missing', () => {
    expect(summarize(report({ ...base, node: 'missing' }))).toEqual({
      kind: 'optional',
      ids: ['node'],
    });
  });

  it('never lists unknown or unreachable states', () => {
    const s = summarize(
      report({
        ...base,
        git: 'unknown',
        'git-identity': 'unreachable',
        claude: 'unknown',
        node: 'unknown',
        'ado:org': 'unreachable',
      }),
    );
    expect(s).toEqual({ kind: 'ok' });
  });

  it('lists only git when the identity is also missing without git', () => {
    expect(
      summarize(report({ ...base, git: 'missing', 'git-identity': 'missing' })),
    ).toEqual({ kind: 'fix', ids: ['git'] });
  });

  it('lists the identity when git is there', () => {
    expect(summarize(report({ ...base, 'git-identity': 'missing' }))).toEqual({
      kind: 'fix',
      ids: ['git-identity'],
    });
  });
});
