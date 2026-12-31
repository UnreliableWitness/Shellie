import { describe, expect, it } from 'vitest';
import type { Connection, ConnectionInput } from '../../shared/types';
import { fixSignIn, type FixSignInDeps } from './fixSignIn';

const c = (over: Partial<Connection>): Connection => ({
  id: 'a',
  name: 'contoso',
  organizationUrl: 'https://dev.azure.com/contoso',
  project: over.id ?? 'a',
  user: 'Anna',
  status: 'unauthorized',
  checkedAt: null,
  userUniqueName: 'anna@contoso.com',
  provider: 'azure-devops',
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
  ...over,
});
const gh = (over: Partial<Connection>, repository?: string) =>
  c({
    provider: 'github',
    organizationUrl: 'https://github.com/acme',
    userUniqueName: 'anna-x',
    github: {
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      ...(repository && { repository }),
    },
    ...over,
  });

function setup(
  list: Connection[],
  o: { who?: string | null; refuse?: string[] } = {},
) {
  const saved: ConnectionInput[] = [];
  let forgotten = 0;
  const d: FixSignInDeps = {
    list: () => list,
    signIn: async () => ({
      token: 'new-token',
      who: o.who === undefined ? list[0].userUniqueName : o.who,
    }),
    save: async (input) => {
      if (o.refuse?.includes(input.id!))
        throw new Error('This token cannot reach it.');
      saved.push(input);
    },
    forgetSignIn: () => void forgotten++,
  };
  return { d, saved, forgotten: () => forgotten };
}
const ids = (s: ConnectionInput[]) => s.map((x) => x.id);

describe('fixing a sign-in', () => {
  it('repairs the project and every rejected one of its organization', async () => {
    const t = setup([
      c({ id: 'a' }),
      c({ id: 'b' }),
      c({ id: 'works', status: 'ok' }),
      c({ id: 'away', status: 'unreachable' }),
      c({ id: 'other', organizationUrl: 'https://dev.azure.com/fabrikam' }),
    ]);
    expect(await fixSignIn(t.d, 'a', { pat: 'x' })).toEqual({
      fixed: ['a', 'b'],
      skipped: [],
    });
    expect(ids(t.saved)).toEqual(['a', 'b']);
    expect(t.saved[0]).toMatchObject({
      pat: 'new-token',
      project: 'a',
      organizationUrl: 'https://dev.azure.com/contoso',
    });
    expect(t.forgotten()).toBe(1);
  });

  it('repairs a GitHub login’s projects over its owners, and keeps their board and repository', async () => {
    const t = setup([
      gh({ id: 'a' }, 'kwito'),
      gh({ id: 'b', userUniqueName: 'Anna-X' }),
      gh({ id: 'someone', userUniqueName: 'bob' }),
    ]);
    await fixSignIn(t.d, 'a', { signIn: true });
    expect(ids(t.saved)).toEqual(['a', 'b']);
    expect(t.saved[0].github?.repository).toBe('kwito');
  });

  it('skips the one the sign-in cannot reach and saves the others', async () => {
    const t = setup([c({ id: 'a' }), c({ id: 'b' }), c({ id: 'd' })], {
      refuse: ['b'],
    });
    expect(await fixSignIn(t.d, 'a', { pat: 'x' })).toEqual({
      fixed: ['a', 'd'],
      skipped: [{ name: 'b', why: 'This token cannot reach it.' }],
    });
  });

  it('asks before another account takes over, then repairs only that project', async () => {
    const t = setup([c({ id: 'a' }), c({ id: 'b' })], {
      who: 'bob@contoso.com',
    });
    expect(await fixSignIn(t.d, 'a', { pat: 'x' })).toEqual({
      otherAccount: { was: 'anna@contoso.com', now: 'bob@contoso.com' },
    });
    expect(t.saved).toEqual([]);
    expect(t.forgotten()).toBe(0);
    expect(
      await fixSignIn(t.d, 'a', { pat: 'x' }, { otherAccount: true }),
    ).toEqual({ fixed: ['a'], skipped: [] });
  });

  it('repairs only the project when who it was is not known', async () => {
    const t = setup([gh({ id: 'a', userUniqueName: null }), gh({ id: 'b' })], {
      who: 'anna-x',
    });
    await fixSignIn(t.d, 'a', { pat: 'x' });
    expect(ids(t.saved)).toEqual(['a']);
  });
});
