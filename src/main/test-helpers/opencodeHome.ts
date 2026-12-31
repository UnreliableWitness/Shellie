import fs from 'node:fs';
import path from 'node:path';

/**
 * Gives an OpenCode that a test really starts folders of its own under `root`: nothing of the person's settings,
 * sign-ins and sessions is read or written. Gives the home folder. For a test file of its own: it changes the
 * environment of the process.
 */
export function ownOpencodeHome(root: string): string {
  const home = path.join(root, 'home');
  fs.mkdirSync(home, { recursive: true });
  for (const k of Object.keys(process.env))
    if (/^(OPENCODE|XDG_|CLAUDE|OTEL_|GIT_CONFIG)/.test(k))
      delete process.env[k];
  Object.assign(process.env, {
    HOME: home,
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    OPENCODE_DISABLE_MODELS_FETCH: '1',
    // In a new home it would fetch its plugin package first.
    npm_config_registry: 'http://127.0.0.1:9',
    npm_config_fetch_retries: '0',
    // The person's git settings are not in the made-up home.
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  });
  return home;
}
