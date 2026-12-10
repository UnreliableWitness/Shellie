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

  it('a name that would leave the folder is never written', async () => {
    const got = await gatherMapFiles(
      git,
      [{ name: '../evil', path: repo, baseBranch: 'main' }],
      dest,
    );
    expect(got.repos).toEqual([]);
    expect(fs.readdirSync(path.dirname(dest))).not.toContain('evil');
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
