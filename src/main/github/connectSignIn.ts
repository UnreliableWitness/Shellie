/**
 * The sign-in of the GitHub connect screen: the device flow with the scopes a project needs. Unlike the brain's
 * sign-in nothing is stored: the token is held here, in memory, until the connection is saved, the person cancels
 * or the app quits. States and answers never carry it.
 */
import { errorMessage } from '../../shared/errors';
import type { GithubConnectState } from '../../shared/ipc';
import { NOT_SET_UP, type FlowEnd } from './deviceFlow';

/**
 * Issues, pull requests and checks; the board's Status; pushing a change to `.github/workflows`; the organizations
 * the account belongs to (`GET /user/orgs` leaves some out without `read:org`).
 */
export const CONNECT_SCOPES = 'repo project workflow read:org';
/** A connect screen has another way in: a pasted token. */
const pasteInstead = (message: string) =>
  message === NOT_SET_UP ? `${message}. Paste a token instead.` : message;
const DEVICE_PAGE = 'https://github.com/login/device';

type StartedFlow = {
  userCode: string;
  verificationUri: string;
  finished: Promise<FlowEnd>;
};

type ConnectSignInDeps = {
  flow: { start(scope: string): Promise<StartedFlow>; cancel(): void };
  /** The account a token belongs to; null when GitHub does not say. */
  login: (token: string) => Promise<string | null>;
  openExternal: (url: string) => Promise<void>;
  broadcast: (state: GithubConnectState) => void;
};

export type ConnectSignIn = {
  /** Asks GitHub a code; opens nothing. */
  start(): Promise<{ userCode: string; verificationUri: string }>;
  /** Stops a waiting flow and drops the token. */
  cancel(): void;
  /** GitHub's device page, where the code is typed. */
  openPage(): Promise<void>;
  /** The approved token, or null. */
  token(): string | null;
  /** The account of the approved token, or null. */
  login(): string | null;
  /** Drops the token once the connection is saved. */
  forget(): void;
};

const ENDED: Record<'expired' | 'denied', string> = {
  expired: 'The code ran out. Start the sign-in again.',
  denied:
    'The sign-in was declined on GitHub. Start it again to try once more.',
};

export function createConnectSignIn(d: ConnectSignInDeps): ConnectSignIn {
  /** The sign-in under way; an older one finds itself replaced (`mine !== current`) and does nothing more. */
  let current: object | null = null;
  let token: string | null = null;
  let account: string | null = null;
  const say = (
    state: GithubConnectState['state'],
    login: string | null = null,
    message: string | null = null,
  ) => d.broadcast({ state, login, message });
  const stop = () => {
    d.flow.cancel();
    current = null;
    token = null;
    account = null;
  };
  const reset = () => {
    stop();
    say('idle');
  };
  return {
    start: async () => {
      stop();
      const mine = {};
      current = mine;
      let s: StartedFlow;
      try {
        s = await d.flow.start(CONNECT_SCOPES);
      } catch (e) {
        if (mine === current) current = null;
        throw e instanceof Error && e.message === NOT_SET_UP
          ? new Error(pasteInstead(e.message))
          : e;
      }
      // Cancelled, or started again, while GitHub was asked: nothing is waited for.
      if (mine !== current) throw new Error('The sign-in was cancelled');
      say('waiting');
      void s.finished.then(async (e) => {
        if (mine !== current) return;
        if (!('token' in e)) {
          if (e.state === 'cancelled') return;
          current = null;
          say(
            e.state,
            null,
            e.state === 'failed' ? pasteInstead(e.message) : ENDED[e.state],
          );
          return;
        }
        let login: string | null;
        try {
          login = await d.login(e.token);
        } catch (err) {
          if (mine !== current) return;
          current = null;
          say('failed', null, errorMessage(err));
          return;
        }
        if (mine !== current) return;
        if (!login) {
          current = null;
          say(
            'failed',
            null,
            'GitHub did not say who signed in. Start the sign-in again.',
          );
          return;
        }
        token = e.token;
        account = login;
        say('signed-in', login);
      });
      return { userCode: s.userCode, verificationUri: s.verificationUri };
    },
    cancel: reset,
    openPage: async () => {
      await d.openExternal(DEVICE_PAGE).catch(() => undefined);
    },
    token: () => token,
    login: () => account,
    forget: reset,
  };
}
