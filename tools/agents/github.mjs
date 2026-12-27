// A thin `gh api` wrapper for the agent scripts. The token is passed to gh's own environment only,
// never put in process.env, so an agent started from the same process cannot inherit it.
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';

/**
 * The App token, handed over in a file the script reads and deletes at once, so it is never in an
 * environment an agent started by this process could see.
 * @param {string | undefined} path
 */
export function readTokenFile(path) {
  // no path, or no file (the optional project token when its secret is not set): no token
  if (!path || !existsSync(path)) return undefined;
  const token = readFileSync(path, 'utf8').trim();
  rmSync(path, { force: true });
  return token;
}

/** Waits between tries of a GitHub call that failed on GitHub's side: about 2, 4 and 8 seconds. */
export const RETRY_DELAYS_MS = [2000, 4000, 8000];

/**
 * Whether a failed gh call is GitHub being briefly unavailable, worth another try. A 503 and "No server is
 * currently available" mean the request was refused before anything happened, so any call may be repeated.
 * Other 5xx (500, 502, 504) may come after the write was done: only reads are repeated then, so a comment is
 * never posted twice.
 * @param {string} message the error's text (gh prints `gh: HTTP 503` on stderr)
 * @param {boolean} write the call changes something (POST, PATCH, PUT, DELETE, a GraphQL mutation)
 */
export function isTransientGhError(message, write) {
  const m = String(message ?? '');
  if (/HTTP 503\b|No server is currently available/i.test(m)) return true;
  return !write && /HTTP 5\d\d\b/.test(m);
}

/**
 * Runs a gh call, trying again after a short wait while GitHub answers with a transient 5xx.
 * @template T
 * @param {() => Promise<T>} call
 * @param {{ write: boolean, sleep?: (ms: number) => Promise<void>, delays?: number[] }} o
 * @returns {Promise<T>}
 */
export async function withRetry(
  call,
  {
    write,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    delays = RETRY_DELAYS_MS,
  },
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (e) {
      if (
        attempt >= delays.length ||
        !isTransientGhError(`${e?.message ?? ''}\n${e?.stderr ?? ''}`, write)
      )
        throw e;
      console.log(
        `GitHub was unavailable (${String(e?.message ?? e)
          .split('\n')[0]
          .slice(0, 200)}); trying again in ${delays[attempt] / 1000} s`,
      );
      await sleep(delays[attempt]);
    }
  }
}

/**
 * Writes step outputs for the workflow (`key=value` lines in $GITHUB_OUTPUT); nothing outside Actions.
 * @param {Record<string, string | number | boolean>} values
 */
export function setOutputs(values) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  appendFileSync(
    file,
    Object.entries(values)
      .map(([k, v]) => `${k}=${v}\n`)
      .join(''),
  );
}

/** Labels whose arrival means the implementer may take an issue now: one is ready, or an agent PR stopped
 * counting against the open-PR limit (parked for the owner, or merged). */
const IMPLEMENT_LABELS = [
  'agent:ready',
  'agent:awaits-owner',
  'agent:hold-merge',
  'agent:merged',
];

/**
 * Whether what a client changed is worth starting the implementer for.
 * @param {{ labelsAdded: string[] }} changes
 */
export const startsImplement = (changes) =>
  changes.labelsAdded.some((l) => IMPLEMENT_LABELS.includes(l));

/** Calls that change what the project board shows (an issue's labels or state, an agent PR's labels). */
const BOARD_CALLS = [
  'addLabels',
  'removeLabel',
  'close',
  'reopen',
  'createIssue',
  'mergePull',
  'createPull',
];

/**
 * @param {string} repo owner/name
 * @param {string | undefined} token a GitHub App installation token; without one gh uses its own login (local dry runs)
 * @param {{ exec?: typeof execFile, sleep?: (ms: number) => Promise<void> }} [deps] for tests
 */
export function createGitHub(repo, token, { exec = execFile, sleep } = {}) {
  const env = token ? { ...process.env, GH_TOKEN: token } : process.env;
  const once = (path, { method = 'GET', body, paginate = false } = {}) =>
    new Promise((resolve, reject) => {
      const args = [
        'api',
        '-X',
        method,
        path.startsWith('/') ? path.slice(1) : path,
      ];
      if (paginate) args.push('--paginate', '--slurp');
      if (body !== undefined) args.push('--input', '-');
      const child = exec(
        'gh',
        args,
        { env, maxBuffer: 64 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err)
            return reject(
              Object.assign(
                new Error(`gh ${method} ${path}: ${stderr || err.message}`),
                { stderr },
              ),
            );
          resolve(String(stdout).trim() ? JSON.parse(String(stdout)) : null);
        },
      );
      child?.stdin?.end(body === undefined ? '' : JSON.stringify(body));
    });
  const api = (path, o = {}) =>
    withRetry(() => once(path, o), {
      write: (o.method ?? 'GET') !== 'GET',
      sleep,
    });
  const list = async (path) => (await api(path, { paginate: true })).flat();
  const r = `repos/${repo}`;
  const noPulls = (items) => items.filter((i) => !i.pull_request);

  const client = {
    listOpenIssues: async () =>
      noPulls(await list(`${r}/issues?state=open&per_page=100`)),
    listRecentIssues: async (days) =>
      noPulls(
        await list(
          `${r}/issues?state=all&per_page=100&since=${new Date(Date.now() - days * 86400000).toISOString()}`,
        ),
      ),
    listComments: (n) => list(`${r}/issues/${n}/comments?per_page=100`),
    comment: (n, body) =>
      api(`${r}/issues/${n}/comments`, { method: 'POST', body: { body } }),
    editComment: (id, body) =>
      api(`${r}/issues/comments/${id}`, { method: 'PATCH', body: { body } }),
    addLabels: (n, labels) =>
      api(`${r}/issues/${n}/labels`, { method: 'POST', body: { labels } }),
    removeLabel: (n, label) =>
      api(`${r}/issues/${n}/labels/${encodeURIComponent(label)}`, {
        method: 'DELETE',
      }).catch((e) => {
        if (!/404|Not Found/i.test(e.message)) throw e;
      }),
    close: (n, reason) =>
      api(`${r}/issues/${n}`, {
        method: 'PATCH',
        body: { state: 'closed', state_reason: reason },
      }),
    listLabels: async () =>
      (await list(`${r}/labels?per_page=100`)).map((l) => l.name),
    createLabel: (l) => api(`${r}/labels`, { method: 'POST', body: l }),
    listBranches: async () =>
      (await list(`${r}/branches?per_page=100`)).map((b) => b.name),
    listOpenPulls: () => list(`${r}/pulls?state=open&per_page=100`),
    findIssueByLabel: async (label) =>
      noPulls(
        await api(
          `${r}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=1`,
        ),
      )[0] ?? null,
    createIssue: (title, body, labels) =>
      api(`${r}/issues`, { method: 'POST', body: { title, body, labels } }),
    editIssueBody: (n, body) =>
      api(`${r}/issues/${n}`, { method: 'PATCH', body: { body } }),
    getIssue: (n) => api(`${r}/issues/${n}`),
    listPullFiles: async (n) =>
      (await list(`${r}/pulls/${n}/files?per_page=100`)).map((f) => f.filename),
    createReview: (n, payload) =>
      api(`${r}/pulls/${n}/reviews`, { method: 'POST', body: payload }),
    getPull: (n) => api(`${r}/pulls/${n}`),
    listCheckRuns: async (sha) =>
      (await api(`${r}/commits/${sha}/check-runs?per_page=100`)).check_runs,
    // newest first, every event (push, schedule, manual): mainState judges main's current commit by all of them
    listMainCiRuns: async () =>
      (await api(`${r}/actions/workflows/ci.yml/runs?branch=main&per_page=20`))
        .workflow_runs,
    deleteBranch: (ref) =>
      api(
        `${r}/git/refs/heads/${ref.split('/').map(encodeURIComponent).join('/')}`,
        { method: 'DELETE' },
      ),
    listReviews: (n) => list(`${r}/pulls/${n}/reviews?per_page=100`),
    // the PR's conversation and its line comments, one list
    listPrComments: async (n) => [
      ...(await list(`${r}/issues/${n}/comments?per_page=100`)),
      ...(await list(`${r}/pulls/${n}/comments?per_page=100`)),
    ],
    listPullFileStats: (n) => list(`${r}/pulls/${n}/files?per_page=100`),
    listPullCommits: (n) => list(`${r}/pulls/${n}/commits?per_page=100`),
    updateBranch: (n, sha) =>
      api(`${r}/pulls/${n}/update-branch`, {
        method: 'PUT',
        body: { expected_head_sha: sha },
      }),
    // sha: GitHub refuses the merge if the head moved since it was checked
    mergePull: (n, sha) =>
      api(`${r}/pulls/${n}/merge`, {
        method: 'PUT',
        body: { sha, merge_method: 'squash' },
      }),
    jobLogTail: async (id) => {
      const text = await withRetry(
        () =>
          new Promise((resolve, reject) =>
            exec(
              'gh',
              ['api', `${r}/actions/jobs/${id}/logs`],
              { env, maxBuffer: 64 * 1024 * 1024 },
              (err, stdout, stderr) =>
                err ? reject(Object.assign(err, { stderr })) : resolve(stdout),
            ),
          ),
        { write: false, sleep },
      );
      return String(text)
        .split('\n')
        .map((l) => l.replace(/^\S+Z /, ''))
        .slice(-150)
        .join('\n')
        .slice(-8000);
    },
    listIssuesByLabel: async (label) =>
      noPulls(
        await list(
          `${r}/issues?state=all&labels=${encodeURIComponent(label)}&per_page=100`,
        ),
      ),
    listRecentlyClosedByLabel: async (label, days) =>
      noPulls(
        await list(
          `${r}/issues?state=closed&labels=${encodeURIComponent(label)}&per_page=100&since=${new Date(Date.now() - days * 86400000).toISOString()}`,
        ),
      ),
    // the agents' own finished pull requests, merged or not
    listClosedPullsByLabel: async (label, days) =>
      (
        await list(
          `${r}/issues?state=closed&labels=${encodeURIComponent(label)}&per_page=100&since=${new Date(Date.now() - days * 86400000).toISOString()}`,
        )
      ).filter((i) => i.pull_request),
    // [] when nothing was ever uploaded for the tool (GitHub answers 404 then)
    listCodeAlerts: async (tool) => {
      const alerts = await list(
        `${r}/code-scanning/alerts?state=open&tool_name=${encodeURIComponent(tool)}&per_page=100`,
      ).catch((e) => {
        if (/404|no analysis found/i.test(e.message)) return [];
        throw e;
      });
      return Promise.all(
        alerts.map((a) => api(`${r}/code-scanning/alerts/${a.number}`)),
      );
    },
    createBranch: (name, sha) =>
      api(`${r}/git/refs`, {
        method: 'POST',
        body: { ref: `refs/heads/${name}`, sha },
      }),
    /** @returns {Promise<{ text: string, sha?: string }>} empty without a sha when the file does not exist */
    readFile: async (path, ref) => {
      try {
        const f = await api(`${r}/contents/${path}?ref=${ref}`);
        return {
          text: Buffer.from(f.content, 'base64').toString('utf8'),
          sha: f.sha,
        };
      } catch (e) {
        if (/404|Not Found/i.test(e.message)) return { text: '' };
        throw e;
      }
    },
    writeFile: (path, { branch, text, sha, message }) =>
      api(`${r}/contents/${path}`, {
        method: 'PUT',
        body: {
          branch,
          message,
          content: Buffer.from(text, 'utf8').toString('base64'),
          ...(sha ? { sha } : {}),
        },
      }),
    reopen: (n) =>
      api(`${r}/issues/${n}`, { method: 'PATCH', body: { state: 'open' } }),
    getCommit: (sha) => api(`${r}/commits/${sha}`),
    commitFiles: async (sha) =>
      (await api(`${r}/commits/${sha}`)).files.map((f) => f.filename),
    rerunFailedJobs: (runId) =>
      api(`${r}/actions/runs/${runId}/rerun-failed-jobs`, { method: 'POST' }),
    listReleases: () => api(`${r}/releases?per_page=20`),
    // newest first: the fix and verify task runs, found by their run-name (pr-decide.mjs taskRunTitle)
    listTaskRuns: async () =>
      (await api(`${r}/actions/workflows/agents-pr-task.yml/runs?per_page=100`))
        .workflow_runs,
    compare: (base, head) =>
      api(`${r}/compare/${base}...${encodeURIComponent(head)}`),
    mainSha: async () => (await api(`${r}/git/ref/heads/main`)).object.sha,
    createPull: ({ title, body, head }) =>
      api(`${r}/pulls`, {
        method: 'POST',
        body: { title, body, head, base: 'main', maintainer_can_modify: true },
      }),
  };

  // what this client changed, so a poller can start the board sync only when it moved something
  const changes = { board: false, labelsAdded: new Set() };
  for (const name of BOARD_CALLS) {
    const call = client[name];
    client[name] = async (...args) => {
      const result = await call(...args);
      changes.board = true;
      if (name === 'addLabels')
        for (const l of args[1] ?? []) changes.labelsAdded.add(l);
      return result;
    };
  }
  /** @returns {{ board: boolean, labelsAdded: string[] }} */
  client.changes = () => ({
    board: changes.board,
    labelsAdded: [...changes.labelsAdded],
  });
  return client;
}
