#!/usr/bin/env node
// node tools/ado/wiki-facts-check.mjs <organizationUrl> <project> <keychain-service>
// Shows what Azure DevOps really does with the calls a bot that updates the wiki rests on. It makes one page
// (`/Shellie-facts-<random>`) with a subpage in the project's wiki and deletes both again, and posts one status on
// the project's newest completed pull request and takes it away again.
//   W1 how the tree of pages reads (one call, every level), and how one page reads with its content and ETag
//   W2 a save with the page's ETag is taken; a save with an older ETag is refused, and with which status
//   W3 six writers save the same page with the same ETag at once: exactly one must win. Five rounds.
//   W4 whether a save carries a comment into the page's history
//   P1 whether a status can be posted on a completed pull request, read back and taken away
// Exits 0 only when W2 refused the older ETag, W3 had one winner in every round and P1 took the status.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const [orgUrl, project, service] = process.argv.slice(2);
if (!orgUrl || !project || !service) {
  console.error(
    'Usage: node tools/ado/wiki-facts-check.mjs <organizationUrl> <project> <keychain-service>',
  );
  process.exit(64);
}
const pat = execFileSync(
  'security',
  ['find-generic-password', '-a', 'shellie', '-s', service, '-w'],
  { encoding: 'utf8' },
).trim();
const auth = `Basic ${Buffer.from(`:${pat}`).toString('base64')}`;
const p = encodeURIComponent(project);
const API = 'api-version=7.1';

const call = async (path, init = {}) => {
  const res = await fetch(`${orgUrl}${path}`, {
    ...init,
    headers: {
      authorization: auth,
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  let text = await res.text();
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text.slice(0, 300);
  }
  return { status: res.status, etag: res.headers.get('etag'), body };
};
const say = (k, v) =>
  console.log(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
let ok = true;

const wikis = (await call(`/${p}/_apis/wiki/wikis?${API}`)).body.value ?? [];
say(
  'wikis',
  wikis.map((w) => `${w.name} (${w.type}, mapped ${w.mappedPath})`),
);
const wiki = wikis.find((w) => w.type === 'projectWiki') ?? wikis[0];
if (!wiki) {
  console.error('The project has no wiki');
  process.exit(1);
}
const pages = `/${p}/_apis/wiki/wikis/${wiki.id}/pages`;
const at = (path) => `${pages}?path=${encodeURIComponent(path)}`;
const root = `/Shellie-facts-${randomBytes(3).toString('hex')}`;
const sub = `${root}/A sub page - with a dash`;
const put = (path, content, etag, comment) =>
  call(
    `${at(path)}${comment ? `&comment=${encodeURIComponent(comment)}` : ''}&${API}`,
    {
      method: 'PUT',
      body: JSON.stringify({ content }),
      headers: etag ? { 'if-match': etag } : {},
    },
  );

try {
  const made = await put(root, '# Facts\n\nFirst text.\n');
  say('create', {
    status: made.status,
    etag: made.etag,
    path: made.body.path,
    gitItemPath: made.body.gitItemPath,
  });
  const madeSub = await put(sub, 'Sub text.\n');
  say('create sub', {
    status: madeSub.status,
    path: madeSub.body.path,
    gitItemPath: madeSub.body.gitItemPath,
  });
  const again = await put(root, 'again', null);
  say('create over an existing page, no ETag', {
    status: again.status,
    message: again.body?.message?.slice(0, 120),
  });

  // W1
  const tree = await call(`${at('/')}&recursionLevel=full&${API}`);
  const flat = [];
  const walk = (n) => {
    flat.push(n.path);
    for (const c of n.subPages ?? []) walk(c);
  };
  walk(tree.body);
  say('W1 tree', {
    status: tree.status,
    pages: flat.length,
    ours: flat.filter((x) => x.startsWith(root)),
    keys: Object.keys(tree.body),
  });
  const withContent = await call(
    `${at('/')}&recursionLevel=full&includeContent=true&${API}`,
  );
  const contents = [];
  const walk2 = (n) => {
    if (n.path.startsWith(root)) contents.push([n.path, typeof n.content]);
    for (const c of n.subPages ?? []) walk2(c);
  };
  walk2(withContent.body);
  say('W1 tree with includeContent', contents);
  const one = await call(`${at(root)}&includeContent=true&${API}`);
  say('W1 one page', {
    status: one.status,
    etag: one.etag,
    content: one.body.content,
    keys: Object.keys(one.body),
  });
  const gone = await call(`${at(`${root}/nope`)}&includeContent=true&${API}`);
  say('W1 a page that is not there', {
    status: gone.status,
    typeKey: gone.body?.typeKey,
  });

  // W2 + W4
  const saved = await put(
    root,
    '# Facts\n\nSecond text.\n',
    one.etag,
    'Shellie facts check: second text',
  );
  say('W2 save with the ETag', { status: saved.status, etag: saved.etag });
  const stale = await put(root, '# Facts\n\nStale text.\n', one.etag);
  say('W2 save with the older ETag', {
    status: stale.status,
    typeKey: stale.body?.typeKey,
    message: stale.body?.message?.slice(0, 120),
  });
  if (saved.status !== 200 || stale.status < 400) ok = false;
  const hist = await call(
    `/${p}/_apis/git/repositories/${wiki.repositoryId}/commits?searchCriteria.$top=3&${API}`,
  );
  say(
    'W4 the wiki repository’s newest commits',
    (hist.body.value ?? []).map((c) => c.comment),
  );

  // W3
  let etag = saved.etag;
  for (let round = 1; round <= 5; round += 1) {
    const res = await Promise.all(
      [0, 1, 2, 3, 4, 5].map((i) =>
        put(root, `# Facts\n\nRound ${round} writer ${i}.\n`, etag),
      ),
    );
    const won = res.filter((r) => r.status === 200);
    const now = await call(`${at(root)}&includeContent=true&${API}`);
    say(`W3 round ${round}`, {
      statuses: res.map((r) => r.status),
      winners: won.length,
      content: now.body.content.trim().split('\n').at(-1),
    });
    if (won.length !== 1) ok = false;
    etag = now.etag;
  }
} finally {
  for (const path of [sub, root]) {
    const del = await call(`${at(path)}&${API}`, { method: 'DELETE' });
    say(`delete ${path}`, del.status);
  }
}

// P1
const prs = await call(
  `/${p}/_apis/git/pullrequests?searchCriteria.status=completed&$top=1&${API}`,
);
const pr = prs.body.value?.[0];
if (!pr) say('P1', 'no completed pull request in the project');
else {
  const base = `/${p}/_apis/git/repositories/${pr.repository.id}/pullRequests/${pr.pullRequestId}`;
  const its = (await call(`${base}/iterations?${API}`)).body.value ?? [];
  const last = its.at(-1)?.id;
  const posted = await call(`${base}/statuses?${API}`, {
    method: 'POST',
    body: JSON.stringify({
      state: 'pending',
      description: 'Shellie facts check',
      context: {
        genre: 'shellie-facts',
        name: `check-${randomBytes(3).toString('hex')}`,
      },
      iterationId: last,
    }),
  });
  say('P1 a status on a completed pull request', {
    pr: pr.pullRequestId,
    status: posted.status,
    id: posted.body?.id,
    iterationId: posted.body?.iterationId,
    message: posted.body?.message?.slice(0, 160),
  });
  if (posted.status !== 200) ok = false;
  else {
    const read = await call(`${base}/statuses?${API}`);
    say(
      'P1 read back',
      (read.body.value ?? []).map(
        (s) =>
          `${s.id} ${s.context?.genre}/${s.context?.name} it ${s.iterationId}`,
      ),
    );
    const del = await call(`${base}/statuses/${posted.body.id}?${API}`, {
      method: 'DELETE',
    });
    say('P1 taken away', del.status);
  }
  say('P1 the merge', {
    lastMergeCommit: pr.lastMergeCommit?.commitId,
    strategy: pr.completionOptions?.mergeStrategy,
    closedDate: pr.closedDate,
  });
}
process.exit(ok ? 0 : 1);
