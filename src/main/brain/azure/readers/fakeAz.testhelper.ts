import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AzResource, AzRun } from '../az';

/** Test helper: an answer that makes the fake `az` fail the way Azure says "no rights". */
export const FORBIDDEN = Symbol('forbidden');
/** Test helper: an answer that makes the fake `az` fail with something other than "no rights". */
export const BROKEN = Symbol('broken');

/**
 * Test helper: an `az rest --method get` stand-in. `routes` maps the end of the URL path (no host, no query) to the
 * JSON answer; a path with no route fails as not found. `calls` lists the paths asked for, in order.
 */
export function fakeAz(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const run: AzRun = async (args) => {
    const url = new URL(args[args.indexOf('--url') + 1]);
    calls.push(url.pathname);
    const key = Object.keys(routes).find((k) => url.pathname.endsWith(k));
    if (key === undefined)
      return { code: 3, stdout: '', stderr: '(ResourceNotFound) not found' };
    const answer = routes[key];
    if (answer === FORBIDDEN)
      return {
        code: 1,
        stdout: '',
        stderr: '(AuthorizationFailed) The client does not have authorization',
      };
    if (answer === BROKEN)
      return { code: 1, stdout: '', stderr: 'something else went wrong' };
    return { code: 0, stdout: JSON.stringify(answer), stderr: '' };
  };
  return { run, calls };
}

export const fixture = (name: string): unknown =>
  JSON.parse(
    readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8'),
  ) as unknown;

/** Test helper: the listing entry of a resource with this id. */
export function resource(id: string, type: string): AzResource {
  return {
    id,
    name: id.split('/').pop() ?? '',
    type,
    location: 'westeurope',
    tags: {},
  };
}
