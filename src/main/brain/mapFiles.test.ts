import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git as rawGit,
  makeRepo,
} from '../test-helpers/gitRepo';
import {
  gatherMapFiles,
  isMapFile,
  MAP_LIMITS,
  repoCommits,
  scrubbed,
} from './mapFiles';

const git = new GitClient();
afterAll(cleanupTempRepos);

describe('which files say how the system is built', () => {
  it.each([
    'infra/main.bicep',
    'infra/params/prod.bicepparam',
    'terraform/main.tf',
    'docker-compose.yml',
    'deploy/compose.prod.yaml',
    'src/Api/Dockerfile',
    'azure-pipelines.yml',
    '.github/workflows/deploy.yml',
    'infra/main.parameters.json',
    'src/Api/appsettings.Production.json',
    'charts/web/values.yaml',
    'README.md',
  ])('%s counts', (p) => expect(isMapFile(p)).toBe(true));

  it.each([
    'src/Api/Program.cs',
    '.env',
    'infra/secrets.tfvars',
    'src/Api/local.settings.json',
    'node_modules/x/docker-compose.yml',
    'docs/README.md',
    'package-lock.json',
    'infra/id_rsa.pem',
  ])('%s does not', (p) => expect(isMapFile(p)).toBe(false));
});

describe('a file name that would leave the folder', () => {
  it.each([
    'Dockerfile\\..\\..\\..\\wiki\\component-evil.md',
    '../Dockerfile',
    'infra/../../x.bicep',
    'C:/x/main.bicep',
    'infra/a:b.bicep',
    'infra/a\u0001b.bicep',
  ])('%s is never a map file', (p) => expect(isMapFile(p)).toBe(false));
});

describe('files that only hold secrets', () => {
  it.each([
    'k8s/db-secret.yaml',
    'deploy/sealed-secrets.yaml',
    'helm/values-secrets.yaml',
  ])('%s is not read', (p) => expect(isMapFile(p)).toBe(false));

  it('a Kubernetes Secret is laid out without any of its text', () => {
    const got = scrubbed(
      'apiVersion: v1\nkind: Secret\nmetadata:\n  name: db\ndata:\n  DATABASE_URL: cG9zdGdyZXM6Ly9hOmJAZGI=\n',
    );
    expect(got).not.toContain('cG9z');
  });
});

describe('what is copied, without its secrets', () => {
  it('a setting that holds a secret keeps its name and loses its value', () => {
    const got = scrubbed(
      '{\n  "ConnectionStrings": { "Db": "Server=sql-acme;Password=hunter2hunter2" },\n  "ApiKey": "abc123abc123abc123",\n  "ServiceName": "orders"\n}\n',
    );
    expect(got).not.toContain('hunter2');
    expect(got).not.toContain('abc123abc123');
    expect(got).toContain('"ServiceName": "orders"');
    expect(got).toContain('ApiKey');
  });
});

describe('the forms a secret takes in infrastructure files', () => {
  const S = 'Zx9!kkQ2pp';
  it.each([
    [
      'ARM parameter over two lines',
      `"adminPassword": {\n  "value": "${S}"\n}`,
    ],
    ['bicepparam', `param adminPassword = '${S}'`],
    ['bicep default', `param adminPassword string = '${S}'`],
    ['bicep var', `var storageKey = '${S}'`],
    ['pipeline variable', `- name: DB_PASSWORD\n  value: ${S}`],
    ['postgres url', `DATABASE_URL: postgres://app:${S}@db:5432/x`],
    ['redis url', `url = "redis://:${S}@cache:6379"`],
    [
      'short connection string password',
      `"Db": "Server=sql;Pwd=${S};Database=x"`,
    ],
    ['lowercase password part', `"Db": "Server=sql;Password=welcome${S};"`],
    ['key under another name', `"Jwt": { "Key": "${S}" }`],
    ['signing key', `"SigningKey": "${S}"`],
    ['compose list', `    - POSTGRES_PASSWORD=${S}`],
    ['compose quoted list', `    - "MSSQL_SA_PASSWORD=${S}"`],
    ['compose token', `    - API_TOKEN=${S}`],
    ['command flag', `command: redis-server --requirepass ${S}`],
    ['password flag', `run: tool --password ${S} --port 80`],
    ['authorization header', `Authorization: Basic ${S}`],
    ['dockerfile arg', `ARG NPM_TOKEN=${S}`],
    ['dockerfile env', `ENV API_TOKEN ${S}`],
    ['minified json', `{"x":1,"Password":"${S}","y":2}`],
    ['terraform default', `variable "db_password" {\n  default = "${S}"\n}`],
    [
      'cut pem',
      `key: |\n  -----BEGIN RSA PRIVATE KEY-----\n  MIIE${S}abc\n  def${S}`,
    ],
  ])('%s', (_name, text) => {
    expect(scrubbed(`before: 1\n${text}\nafter: 2\n`)).not.toContain(S);
  });

  it('keeps what the map needs: names, hosts, ports', () => {
    const got = scrubbed(
      'services:\n  web:\n    image: acme/web\n    ports:\n      - "8080:80"\n    environment:\n      - ORDERS_URL=http://orders:5000\n      - QUEUE_NAME=orders\n"Db": "Server=sql-acme-prod;Database=orders;Pwd=x1"\nurl: postgres://app:pw@db-host:5432/shop\n',
    );
    for (const kept of [
      'acme/web',
      '8080:80',
      'http://orders:5000',
      'QUEUE_NAME=orders',
      'Server=sql-acme-prod',
      'Database=orders',
      'db-host:5432/shop',
    ])
      expect(got).toContain(kept);
  });
});

describe('gathering', () => {
  let dest: string;
  let repo: string;
  beforeEach(() => {
    dest = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-map-'));
    repo = makeRepo('web');
    fs.mkdirSync(path.join(repo, 'infra'));
    commitFile(
      repo,
      'infra/main.bicep',
      "resource app 'x' = { name: 'ca-web' }\n",
    );
    commitFile(repo, 'app.ts', 'export {}\n');
    commitFile(
      repo,
      'appsettings.json',
      '{ "Password": "hunter2hunter2", "Queue": "orders" }\n',
    );
    addOrigin(repo);
  });

  it('copies the counting files of the base branch as committed, and says which commit', async () => {
    // What is only in the working folder is not read.
    fs.writeFileSync(path.join(repo, 'docker-compose.yml'), 'services: {}\n');
    const got = await gatherMapFiles(
      git,
      [{ name: 'web', path: repo, baseBranch: 'main' }],
      dest,
    );
    const head = rawGit(repo, 'rev-parse', 'HEAD').trim();
    expect(got.repos).toEqual([
      { name: 'web', commit: head, files: 3, left: 0 },
    ]);
    expect(
      fs.readFileSync(path.join(dest, 'web/infra/main.bicep'), 'utf8'),
    ).toContain('ca-web');
    expect(fs.existsSync(path.join(dest, 'web/app.ts'))).toBe(false);
    expect(fs.existsSync(path.join(dest, 'web/docker-compose.yml'))).toBe(
      false,
    );
    expect(
      fs.readFileSync(path.join(dest, 'web/appsettings.json'), 'utf8'),
    ).not.toContain('hunter2');
    expect(got.notes).toEqual([]);
  });

  it('a repository that is not on this computer is left out and named', async () => {
    const got = await gatherMapFiles(
      git,
      [
        { name: 'web', path: repo, baseBranch: 'main' },
        { name: 'gone', path: path.join(dest, 'nope'), baseBranch: 'main' },
      ],
      dest,
    );
    expect(got.repos.map((r) => r.name)).toEqual(['web']);
    expect(got.notes).toEqual(['gone is not on this computer']);
  });

  it('takes no more files than the limit, the ones nearest the root first', async () => {
    for (let i = 0; i < 6; i++)
      commitFile(repo, `infra/m${i}.bicep`, `// ${i}\n`);
    rawGit(repo, 'push', '-q', 'origin', 'main');
    const got = await gatherMapFiles(
      git,
      [{ name: 'web', path: repo, baseBranch: 'main' }],
      dest,
      { ...MAP_LIMITS, filesPerRepo: 4 },
    );
    expect(got.repos[0]).toMatchObject({ files: 4, left: 5 });
    expect(fs.existsSync(path.join(dest, 'web/README.md'))).toBe(true);
  });

  it('a repository with an odd name is laid out under a plain folder name, inside the folder', async () => {
    const got = await gatherMapFiles(
      git,
      [
        { name: '../evil', path: repo, baseBranch: 'main' },
        { name: 'café (api)', path: repo, baseBranch: 'main' },
        { name: 'CON', path: repo, baseBranch: 'main' },
      ],
      dest,
    );
    expect(got.repos.map((r) => r.name)).toEqual([
      'evil',
      'cafe-api',
      'repo-CON',
    ]);
    expect(fs.readdirSync(path.dirname(dest))).not.toContain('evil');
    expect(fs.existsSync(path.join(dest, 'evil/infra/main.bicep'))).toBe(true);
  });

  it('two repositories with the same name each get their own folder and record', async () => {
    const other = makeRepo('web');
    commitFile(other, 'README.md', 'the other one\n');
    addOrigin(other);
    const list = [
      { name: 'web', path: repo, baseBranch: 'main' },
      { name: 'Web', path: other, baseBranch: 'main' },
    ];
    const got = await gatherMapFiles(git, list, dest);
    expect(got.repos.map((r) => r.name)).toEqual(['web', 'Web-2']);
    expect(fs.readFileSync(path.join(dest, 'Web-2/README.md'), 'utf8')).toBe(
      'the other one\n',
    );
    expect(Object.keys(await repoCommits(git, list))).toEqual(['web', 'Web-2']);
  });

  it('lists what it laid out in FILES.txt, with forward slashes', async () => {
    await gatherMapFiles(
      git,
      [{ name: 'web', path: repo, baseBranch: 'main' }],
      dest,
    );
    expect(
      fs.readFileSync(path.join(dest, 'FILES.txt'), 'utf8').trim().split('\n'),
    ).toEqual([
      '.map/web/README.md',
      '.map/web/appsettings.json',
      '.map/web/infra/main.bicep',
    ]);
  });

  it('a file that cannot be written is left out; the rest and the other repositories are read', async () => {
    // A file and a folder of the same name once case is ignored (macOS, Windows), or a name Windows refuses.
    commitFile(repo, 'Dockerfile', 'FROM node\n');
    fs.mkdirSync(path.join(repo, 'k8s'));
    commitFile(repo, 'k8s/a.yaml', 'kind: Deployment\n');
    rawGit(repo, 'push', '-q', 'origin', 'main');
    fs.mkdirSync(path.join(dest, 'web'), { recursive: true });
    // In the way: a folder where the Dockerfile must go.
    fs.mkdirSync(path.join(dest, 'web', 'Dockerfile'));
    const got = await gatherMapFiles(
      git,
      [{ name: 'web', path: repo, baseBranch: 'main' }],
      dest,
    );
    expect(got.repos[0].files).toBe(4);
    expect(got.notes).toEqual(['1 file of web could not be laid out']);
  });

  it('repoCommits says where each base branch is, without copying', async () => {
    expect(
      await repoCommits(git, [{ name: 'web', path: repo, baseBranch: 'main' }]),
    ).toEqual({ web: rawGit(repo, 'rev-parse', 'HEAD').trim() });
  });
});

describe('a repository that cannot be fetched', () => {
  it('is read as it was last fetched, and the result says so', async () => {
    const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-map-'));
    const repo = makeRepo('api');
    commitFile(repo, 'docker-compose.yml', 'services: {}\n');
    const got = await gatherMapFiles(
      git,
      [{ name: 'api', path: repo, baseBranch: 'main' }],
      dest,
    );
    expect(got.repos[0].files).toBe(2);
    expect(got.notes).toEqual(['api was read as last fetched']);
  });
});
