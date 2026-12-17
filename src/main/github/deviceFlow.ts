/**
 * GitHub's device flow: Shellie asks a short code, the person types it on a GitHub page in their browser, and
 * Shellie polls until GitHub hands over a token. No client secret, no window of our own, no redirect.
 */
import { errorMessage } from '../../shared/errors';

const CODE_URL = 'https://github.com/login/device/code';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const SLOW_DOWN_MS = 5000;
export const NOT_SET_UP = "Shellie's GitHub sign-in is not set up";
/** Answers that mean the app itself is wrong; waiting longer changes nothing. */
const APP_ERRORS = new Set([
  'device_flow_disabled',
  'incorrect_client_credentials',
  'unsupported_grant_type',
  'incorrect_device_code',
]);

export type FlowDeps = {
  clientId: string;
  fetch: typeof fetch;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

export type FlowEnd =
  | { token: string }
  | { state: 'expired' | 'denied' | 'cancelled' }
  | { state: 'failed'; message: string };

type Json = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export class GithubDeviceFlow {
  private running: { cancelled: boolean } | null = null;

  constructor(private readonly d: FlowDeps) {}

  private async post(url: string, body: Record<string, string>): Promise<Json> {
    const res = await this.d.fetch(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(body).toString(),
    });
    return (await res.json()) as Json;
  }

  /**
   * Asks a code; resolves once GitHub gave one. `finished` settles with the token or with how it ended; it never
   * rejects. A flow still running is cancelled. `scope`: GitHub's scopes, space separated.
   */
  async start(scope: string): Promise<{
    userCode: string;
    verificationUri: string;
    finished: Promise<FlowEnd>;
  }> {
    this.cancel();
    const run = { cancelled: false };
    this.running = run;
    let code: Json;
    try {
      code = await this.post(CODE_URL, {
        client_id: this.d.clientId,
        scope,
      });
    } catch (e) {
      throw new Error(`Can't reach GitHub: ${errorMessage(e)}`);
    }
    const deviceCode = str(code.device_code);
    const userCode = str(code.user_code);
    const verificationUri = str(code.verification_uri);
    if (!deviceCode || !userCode || !verificationUri)
      throw new Error(NOT_SET_UP);
    const expiresAt = this.d.now() + (Number(code.expires_in) || 900) * 1000;
    const interval = (Number(code.interval) || 5) * 1000;
    return {
      userCode,
      verificationUri,
      finished: this.poll(run, deviceCode, interval, expiresAt),
    };
  }

  private async poll(
    run: { cancelled: boolean },
    deviceCode: string,
    interval: number,
    expiresAt: number,
  ): Promise<FlowEnd> {
    let wait = interval;
    for (;;) {
      if (run.cancelled) return { state: 'cancelled' };
      await this.d.sleep(wait);
      if (run.cancelled) return { state: 'cancelled' };
      if (this.d.now() >= expiresAt) return { state: 'expired' };
      let answer: Json;
      try {
        answer = await this.post(TOKEN_URL, {
          client_id: this.d.clientId,
          device_code: deviceCode,
          grant_type: GRANT,
        });
      } catch {
        // The network or GitHub hiccuped: the code is still good, ask again.
        continue;
      }
      // A token that arrives after a cancel is dropped: the person walked away.
      if (run.cancelled) return { state: 'cancelled' };
      const token = str(answer.access_token);
      if (token) return { token };
      const error = str(answer.error);
      if (error === 'slow_down') wait += SLOW_DOWN_MS;
      else if (error === 'expired_token') return { state: 'expired' };
      else if (error === 'access_denied') return { state: 'denied' };
      else if (APP_ERRORS.has(error))
        return { state: 'failed', message: NOT_SET_UP };
    }
  }

  cancel(): void {
    if (this.running) this.running.cancelled = true;
    this.running = null;
  }
}
