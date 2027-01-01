/**
 * Files in a repository the pass never reads: settings that hold secrets, keys, and git's own folder (a remote URL may
 * carry a token). As gitignore-style patterns under the folder.
 */
export const SECRET_PATHS = [
  '.git/**',
  '**/.git/**',
  '**/.env',
  '**/.env.*',
  '**/*.pem',
  '**/*.key',
  '**/*.pfx',
  '**/*.p12',
  '**/id_rsa*',
  '**/id_ed25519*',
  '**/.npmrc',
  '**/.netrc',
  '**/.pypirc',
  '**/.git-credentials',
  '**/*credentials*',
  '**/*secret*',
  '**/appsettings.*.json',
  '**/local.settings.json',
];
