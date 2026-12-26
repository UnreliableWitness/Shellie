import { describe, expect, it } from 'vitest';
import {
  newAgents,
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

  it('is optional, never a fix, when the Azure CLI is missing or signed out', () => {
    for (const az of ['missing', 'signed-out'] as const)
      expect(summarize(report({ ...base, az }))).toEqual({
        kind: 'optional',
        ids: ['az'],
      });
  });

  it('is unsure when git, the identity or every working agent could not be checked', () => {
    const s = summarize(
      report({
        ...base,
        git: 'unknown',
        'git-identity': 'unknown',
        claude: 'unknown',
        node: 'unknown',
        'ado:org': 'unreachable',
      }),
    );
    expect(s).toEqual({
      kind: 'unsure',
      ids: ['git', 'git-identity', 'claude'],
    });
  });

  it('is not unsure about an unknown agent when another agent is ok', () => {
    expect(
      summarize(report({ ...base, claude: 'unknown', opencode: 'ok' })),
    ).toEqual({ kind: 'ok' });
  });

  it('puts fix before unsure, and unsure before optional', () => {
    expect(
      summarize(report({ ...base, git: 'unknown', claude: 'missing' })),
    ).toEqual({ kind: 'fix', ids: ['claude'] });
    expect(
      summarize(
        report({ ...base, 'git-identity': 'unknown', node: 'missing' }),
      ),
    ).toEqual({ kind: 'unsure', ids: ['git-identity'] });
  });

  it('never lists unknown node or unreachable states', () => {
    const s = summarize(
      report({
        ...base,
        'git-identity': 'unreachable',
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

describe('withNeeded', () => {
  const needed = (states: Record<string, SetupState>) =>
    Object.fromEntries(report(states).checks.map((c) => [c.id, c.needed]));

  it('needs every signed-out agent when none works', () => {
    expect(
      needed({
        ...base,
        claude: 'signed-out',
        copilot: 'signed-out',
        opencode: 'signed-out',
      }),
    ).toMatchObject({ claude: true, copilot: true, opencode: true });
  });

  it('needs no agent once one works', () => {
    expect(
      needed({ ...base, claude: 'signed-out', opencode: 'unknown' }),
    ).toMatchObject({ claude: false, opencode: false, copilot: false });
  });

  it('never needs node or a connection', () => {
    expect(
      needed({ ...base, node: 'missing', 'ado:c1': 'refused' }),
    ).toMatchObject({
      git: true,
      'git-identity': true,
      node: false,
      'ado:c1': false,
    });
  });
});

describe('newAgents', () => {
  const at = (id: SetupCheck['id'], state: SetupState, detail?: string) => ({
    id,
    state,
    detail: detail ?? null,
    needed: false,
  });
  const look = (...checks: SetupCheck[]) => ({ checkedAt: '', checks });

  it('what is there on the first look is no news', () => {
    expect(newAgents(look(at('claude', 'ok'), at('git', 'ok')), null)).toEqual({
      fresh: [],
      known: ['claude'],
    });
  });

  it('names one that came, signed in or not, and keeps one that left', () => {
    expect(
      newAgents(
        look(
          at('claude', 'missing'),
          at('codex', 'signed-out'),
          at('copilot', 'unknown', 'installed'),
          at('opencode', 'unknown'),
        ),
        ['claude'],
      ),
    ).toEqual({
      fresh: ['codex', 'copilot'],
      known: ['claude', 'codex', 'copilot'],
    });
  });
});
