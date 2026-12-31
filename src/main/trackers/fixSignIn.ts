/**
 * `connections:fixSignIn`: one new sign-in for a project whose sign-in was rejected, and for every other rejected one
 * of the same account. A sign-in that works is never replaced, and another account takes over only this one project,
 * after the person said so.
 */
import { errorMessage } from '../../shared/errors';
import type { FixedSignIns, GithubAuth } from '../../shared/ipc';
import type { Connection, ConnectionInput } from '../../shared/types';

export type FixSignInDeps = {
  list: () => Connection[];
  /** The token of the new sign-in and whose it is; throws when it is refused. */
  signIn: (
    c: Connection,
    auth: GithubAuth,
  ) => Promise<{ token: string; who: string | null }>;
  /** Checks that the sign-in reaches the project, then saves it. */
  save: (input: ConnectionInput, auth: GithubAuth) => Promise<unknown>;
  forgetSignIn: () => void;
};

const same = (a: string | null, b: string | null) =>
  a !== null && b !== null && a.toLowerCase() === b.toLowerCase();

const sameAccount = (a: Connection, b: Connection): boolean =>
  a.provider === b.provider &&
  (a.provider === 'github'
    ? same(a.userUniqueName, b.userUniqueName)
    : same(a.organizationUrl, b.organizationUrl) &&
      // A colleague's sign-in in the same organization is another account.
      (b.userUniqueName === null ||
        a.userUniqueName === null ||
        same(a.userUniqueName, b.userUniqueName)));

export async function fixSignIn(
  d: FixSignInDeps,
  connectionId: string,
  auth: GithubAuth,
  o: { otherAccount?: boolean } = {},
): Promise<FixedSignIns> {
  const asked = d.list().find((c) => c.id === connectionId);
  if (!asked) throw new Error('This project is no longer connected.');
  const { token, who } = await d.signIn(asked, auth);
  const was = asked.userUniqueName;
  const other = was !== null && who !== null && !same(was, who);
  if (other && !o.otherAccount)
    return { otherAccount: { was: was!, now: who! } };
  const all = [
    asked,
    ...(other
      ? []
      : d
          .list()
          .filter(
            (c) =>
              c.id !== asked.id &&
              c.status === 'unauthorized' &&
              sameAccount(asked, c),
          )),
  ];
  const fixed: string[] = [];
  const skipped: { name: string; why: string }[] = [];
  // One by one: each is checked before it is saved, and one that fails never keeps the others back.
  for (const c of all)
    try {
      await d.save(
        {
          id: c.id,
          provider: c.provider,
          organizationUrl: c.organizationUrl,
          project: c.project,
          pat: token,
          ...(c.github && { github: c.github }),
        },
        auth,
      );
      fixed.push(c.project);
    } catch (e) {
      skipped.push({ name: c.project, why: errorMessage(e) });
    }
  if (fixed.length > 0) d.forgetSignIn();
  return { fixed, skipped };
}
