// What the scripts here share: their arguments, the token from the Keychain, and calls to Azure DevOps.
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';

/**
 * Reads `<organizationUrl> <project> <keychain-service>` from the command line, or says how to call the script and
 * stops. `more` is what the script takes after those, for that line; `rest` is what was given.
 */
export function connect(more = '') {
  const [script, orgUrl, project, service, ...rest] = process.argv.slice(1);
  if (!orgUrl || !project || !service) {
    console.error(
      `Usage: node tools/ado/${basename(script)} <organizationUrl> <project> <keychain-service>${more}`,
    );
    process.exit(64);
  }
  const pat = execFileSync(
    'security',
    ['find-generic-password', '-a', 'shellie', '-s', service, '-w'],
    { encoding: 'utf8' },
  ).trim();
  const authorization = `Basic ${Buffer.from(`:${pat}`).toString('base64')}`;

  /** The status and parsed body of a call; never throws on an HTTP error. A body is sent as JSON unless `init` says otherwise. */
  const call = async (path, init = {}) => {
    const res = await fetch(`${orgUrl}${path}`, {
      ...init,
      headers: {
        authorization,
        accept: 'application/json',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    });
    let text = await res.text();
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    let body = null;
    try {
      body = text === '' ? null : JSON.parse(text);
    } catch {
      body = { unreadable: text.slice(0, 400) };
    }
    return { status: res.status, etag: res.headers.get('etag'), body };
  };
  /** The parsed body of a call; throws on an HTTP error, and on the sign-in page a token that ended gets with a 203. */
  const ok = async (path, init) => {
    const r = await call(path, init);
    if (r.status >= 300 || r.body?.unreadable !== undefined)
      throw new Error(
        `${r.status} ${path.split('?')[0]}: ${JSON.stringify(r.body).slice(0, 300)}`,
      );
    return r.body;
  };
  return {
    call,
    ok,
    orgUrl,
    authorization,
    p: encodeURIComponent(project),
    rest,
  };
}

export const json = (method, body, type = 'application/json') => ({
  method,
  headers: { 'content-type': type },
  body: JSON.stringify(body),
});
export const say = (k, v) =>
  console.log(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
export const pause = (ms) => new Promise((r) => setTimeout(r, ms));
