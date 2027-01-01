import { describe, expect, it, vi } from 'vitest';
import { heldSignIn } from './heldSignIn';

function make(
  stored: string | null,
  held: { login: string; token: string } | null,
) {
  let user = stored;
  const store = {
    user: () => user,
    token: async () => (user ? `stored-${user}` : null),
    clear: vi.fn(async () => {
      user = null;
    }),
    set: vi.fn(async (u: string) => {
      user = u;
    }),
  };
  const connect = {
    login: () => held?.login ?? null,
    token: () => held?.token ?? null,
  };
  return { store, signIn: heldSignIn(store, connect) };
}
const ANNA = { login: 'anna', token: 'held-anna' };

describe('the GitHub sign-in a join may use', () => {
  it('is the one just made when none is stored, and stores nothing by being used', async () => {
    const { store, signIn } = make(null, ANNA);
    expect(signIn.user()).toBe('anna');
    expect(await signIn.token()).toBe('held-anna');
    expect(store.set).not.toHaveBeenCalled();
  });

  it('is the stored one when there is one', async () => {
    const { signIn } = make('ben', ANNA);
    expect(signIn.user()).toBe('ben');
    expect(await signIn.token()).toBe('stored-ben');
  });

  it('is nobody without either', async () => {
    const { signIn } = make(null, null);
    expect(signIn.user()).toBeNull();
    expect(await signIn.token()).toBeNull();
  });

  it('is kept for a joined brain that signs in with it, and only then', async () => {
    const a = make(null, ANNA);
    await a.signIn.keepFor({
      sharing: { signIn: { kind: 'shellie', user: 'anna' } },
    });
    expect(a.store.set).toHaveBeenCalledWith('anna', 'held-anna');
    const b = make(null, ANNA);
    await b.signIn.keepFor({ sharing: { signIn: null } });
    await b.signIn.keepFor({});
    expect(b.store.set).not.toHaveBeenCalled();
    const c = make('ben', ANNA);
    await c.signIn.keepFor({
      sharing: { signIn: { kind: 'shellie', user: 'ben' } },
    });
    expect(c.store.set).not.toHaveBeenCalled();
  });
});
