#!/usr/bin/env node
// node tools/github/seed-test-project.mjs <owner> <repo> <board title>
// The GitHub twin of tools/ado/seed-test-items.mjs: a private repository, a Projects board with a Status field
// and a "Sprint" iteration field, and the Azure DevOps project's sprint items in the board's current sprint, with
// their states and parents. Signs in through the GitHub CLI (`gh`, scopes repo and project). Idempotent: skips what exists.
import { execFileSync } from 'node:child_process';

const [owner, repo, boardTitle] = process.argv.slice(2);
if (!owner || !repo || !boardTitle) {
  console.error(
    'Usage: node tools/github/seed-test-project.mjs <owner> <repo> <board title>',
  );
  process.exit(64);
}
const gh = (args, input) =>
  execFileSync('gh', args, {
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
const rest = (method, path, body) => {
  const out = gh(
    ['api', '-X', method, path, ...(body ? ['--input', '-'] : [])],
    body ? JSON.stringify(body) : undefined,
  );
  return out ? JSON.parse(out) : null;
};
const gql = (query, variables = {}) => {
  const out = JSON.parse(
    gh(
      ['api', 'graphql', '--input', '-'],
      JSON.stringify({ query, variables }),
    ),
  );
  if (out.errors) throw new Error(JSON.stringify(out.errors));
  return out.data;
};
const tryRest = (method, path, body) => {
  try {
    return rest(method, path, body);
  } catch {
    return null;
  }
};

// The repository.
let repository = tryRest('GET', `/repos/${owner}/${repo}`);
if (repository) console.log(`skip  repository ${owner}/${repo}`);
else {
  gh([
    'repo',
    'create',
    `${owner}/${repo}`,
    '--private',
    '--add-readme',
    '--description',
    'Test project for Shellie: the GitHub twin of the Azure DevOps test project. Seeded by tools/github/seed-test-project.mjs.',
  ]);
  repository = rest('GET', `/repos/${owner}/${repo}`);
  console.log(`made  repository ${owner}/${repo}`);
}
for (const [name, color, description] of [
  ['task', 'f2cb1d', 'A task (the Azure DevOps twin has the type Task)'],
  ['bug', 'd73a4a', 'Something is broken'],
])
  if (!tryRest('GET', `/repos/${owner}/${repo}/labels/${name}`))
    rest('POST', `/repos/${owner}/${repo}/labels`, {
      name,
      color,
      description,
    });

// The board.
const who = gql(
  `query($login: String!) {
     repositoryOwner(login: $login) {
       id
       ... on ProjectV2Owner { projectsV2(first: 50) { nodes { id title number url } } }
     }
   }`,
  { login: owner },
).repositoryOwner;
let board = who.projectsV2.nodes.find((p) => p.title === boardTitle);
if (board) console.log(`skip  board ${board.url}`);
else {
  board = gql(
    `mutation($ownerId: ID!, $title: String!, $repositoryId: ID!) {
       createProjectV2(input: { ownerId: $ownerId, title: $title, repositoryId: $repositoryId }) {
         projectV2 { id title number url }
       }
     }`,
    { ownerId: who.id, title: boardTitle, repositoryId: repository.node_id },
  ).createProjectV2.projectV2;
  console.log(`made  board ${board.url}`);
}

const fieldsOf = () =>
  gql(
    `query($id: ID!) {
       node(id: $id) { ... on ProjectV2 { fields(first: 50) { nodes {
         ... on ProjectV2FieldCommon { id name }
         ... on ProjectV2SingleSelectField { options { id name } }
         ... on ProjectV2IterationField { configuration {
           iterations { id title startDate duration }
           completedIterations { id title startDate duration }
         } }
       } } } }
     }`,
    { id: board.id },
  ).node.fields.nodes;

// Two-week sprints: last one, the current one (started this Monday), the next one.
const day = (d) => d.toISOString().slice(0, 10);
const monday = new Date();
monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
const shifted = (days) => {
  const d = new Date(monday);
  d.setUTCDate(d.getUTCDate() + days);
  return day(d);
};
let fields = fieldsOf();
if (fields.some((f) => f.name === 'Sprint')) console.log('skip  Sprint field');
else {
  gql(
    `mutation($projectId: ID!, $config: ProjectV2IterationFieldConfigurationInput!) {
       createProjectV2Field(input: {
         projectId: $projectId, dataType: ITERATION, name: "Sprint", iterationConfiguration: $config
       }) { projectV2Field { ... on ProjectV2FieldCommon { id } } }
     }`,
    {
      projectId: board.id,
      config: {
        startDate: shifted(-14),
        duration: 14,
        iterations: [
          { title: 'Sprint 1', startDate: shifted(-14), duration: 14 },
          { title: 'Sprint 2', startDate: shifted(0), duration: 14 },
          { title: 'Sprint 3', startDate: shifted(14), duration: 14 },
        ],
      },
    },
  );
  fields = fieldsOf();
  console.log('made  Sprint field with three sprints');
}
const sprintField = fields.find((f) => f.name === 'Sprint');
const statusField = fields.find((f) => f.name === 'Status');
const today = day(new Date());
const current = sprintField.configuration.iterations.find((i) => {
  const end = new Date(i.startDate);
  end.setUTCDate(end.getUTCDate() + i.duration);
  return i.startDate <= today && today < day(end);
});

// The items: [label, title, parent title].
const wanted = [
  [null, 'Checkout: allow saving a delivery address'],
  [null, 'Show estimated delivery date on product page'],
  [null, "Coupon field ignores O'Brien style names"],
  ['task', 'Upgrade payment SDK to v5'],
  [
    'task',
    'Store the address on the customer profile',
    'Checkout: allow saving a delivery address',
  ],
  [
    'task',
    'Validate EU postcodes in the address form',
    'Checkout: allow saving a delivery address',
    'In Progress',
  ],
  [null, 'One-click reorder from order history'],
  [
    'task',
    'Carrier ETA client with retries and timeouts',
    'Show estimated delivery date on product page',
    'Done',
  ],
  [
    'task',
    'Cache ETA per postcode for 15 minutes',
    'Show estimated delivery date on product page',
    'In Progress',
  ],
  [null, 'Same-day delivery slots at checkout'],
  [null, 'Search ignores accents: café does not find cafe'],
  [null, 'Product page LCP over 4 s on mobile'],
  ['bug', 'Focus is lost after closing the cart drawer', null, 'Done'],
];
const issues = new Map(
  rest('GET', `/repos/${owner}/${repo}/issues?state=all&per_page=100`)
    .filter((i) => !i.pull_request)
    .map((i) => [i.title, i]),
);
const setField = (itemId, fieldId, value) =>
  gql(
    `mutation($projectId: ID!, $itemId: ID!, $fieldId: ID!, $value: ProjectV2FieldValue!) {
       updateProjectV2ItemFieldValue(input: {
         projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: $value
       }) { projectV2Item { id } }
     }`,
    { projectId: board.id, itemId, fieldId, value },
  );
for (const [label, title, parentTitle, status = 'Todo'] of wanted) {
  if (issues.has(title)) {
    console.log(`skip  #${issues.get(title).number} ${title}`);
    continue;
  }
  const issue = rest('POST', `/repos/${owner}/${repo}/issues`, {
    title,
    body: 'Seeded by tools/github/seed-test-project.mjs for testing Shellie.',
    labels: label ? [label] : [],
  });
  issues.set(title, issue);
  if (parentTitle)
    rest(
      'POST',
      `/repos/${owner}/${repo}/issues/${issues.get(parentTitle).number}/sub_issues`,
      { sub_issue_id: issue.id },
    );
  // Adding an item that is already on the board answers the same item.
  const itemId = gql(
    `mutation($projectId: ID!, $contentId: ID!) {
       addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) { item { id } }
     }`,
    { projectId: board.id, contentId: issue.node_id },
  ).addProjectV2ItemById.item.id;
  if (current) setField(itemId, sprintField.id, { iterationId: current.id });
  const option = statusField?.options.find((o) => o.name === status);
  if (option)
    setField(itemId, statusField.id, { singleSelectOptionId: option.id });
  console.log(`made  #${issue.number} ${title}`);
}
console.log(
  `\nRepository: https://github.com/${owner}/${repo}\nBoard: ${board.url}`,
);
