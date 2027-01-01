/**
 * The GitHub sign-in a join may use: the one stored for brains, else the one the person just made while choosing
 * repositories, so nobody signs in twice in a row. Using that one stores nothing; `keepFor` does, once a brain that
 * signs in with it is joined.
 */
import type { BrainRepoSignIn } from '../../../shared/brain';
import type { ConnectSignIn } from '../../github/connectSignIn';
import type { GithubSignInStore } from './githubSignIn';

type Store = Pick<GithubSignInStore, 'user' | 'token' | 'clear' | 'set'>;

export function heldSignIn(
  store: Store,
  connect: Pick<ConnectSignIn, 'login' | 'token'>,
) {
  return {
    user: () => store.user() ?? connect.login(),
    token: async () => (store.user() ? store.token() : connect.token()),
    clear: () => store.clear(),
    async keepFor(brain: {
      sharing?: { signIn?: BrainRepoSignIn | null } | null;
    }): Promise<void> {
      const login = connect.login();
      const token = connect.token();
      if (
        brain.sharing?.signIn?.kind === 'shellie' &&
        !store.user() &&
        login &&
        token
      )
        await store.set(login, token);
    },
  };
}
