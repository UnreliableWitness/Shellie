import { describe, expect, it } from 'vitest';
import {
  itemPartOf,
  branchType,
  claudeContext,
  NO_REPO_TASK_MD_NOTE,
  TASK_MD_NOTE,
  renderBranch,
  renderTaskMd,
  slugify,
  taskSlug,
  withItemState,
} from './naming';
import { toItemDetails } from '../main/trackers/azure/details';
import { rewriteBriefHead } from '../main/workspaces/useRepository';
import type { Task, WorkItemDetails } from './types';
import type { BriefRepository } from './briefRepository';

const story = {
  id: '48231',
  type: 'User Story' as const,
  title: 'Show estimated delivery date on product page',
  url: null,
  project: null,
};
const bug = {
  id: '48227',
  type: 'Bug' as const,
  title: 'Coupon code field ignores trailing spaces',
  url: null,
  project: null,
};

describe('slugify', () => {
  it('lowercases and joins words with dashes', () => {
    expect(slugify('Show estimated delivery date')).toBe(
      'show-estimated-delivery-date',
    );
  });
  it('strips accents, emoji and punctuation', () => {
    expect(slugify('Café résumé 🚀 (v2)!')).toBe('cafe-resume-v2');
  });
  it('caps at 40 characters without a trailing dash', () => {
    const s = slugify(
      'This is a very long work item title that keeps going and going forever',
    );
    expect(s.length).toBeLessThanOrEqual(40);
    expect(s.endsWith('-')).toBe(false);
    expect(s).toBe('this-is-a-very-long-work-item-title-that');
  });
  it('returns "task" for an empty result', () => {
    expect(slugify('!!!')).toBe('task');
  });
});

describe('branchType', () => {
  it('is bugfix for bugs and feature otherwise', () => {
    expect(branchType(bug)).toBe('bugfix');
    expect(branchType(story)).toBe('feature');
    expect(branchType({ ...story, type: 'Task' })).toBe('feature');
    expect(branchType(null)).toBe('feature');
  });
  it('treats Basic-process types as features', () => {
    expect(
      branchType({
        id: '1',
        type: 'Issue',
        title: 't',
        url: null,
        project: null,
      }),
    ).toBe('feature');
    expect(
      branchType({
        id: '1',
        type: 'Epic',
        title: 't',
        url: null,
        project: null,
      }),
    ).toBe('feature');
  });
});

describe('renderBranch', () => {
  const tpl = '{type}/{id}-{slug}';
  it('renders a work item', () => {
    expect(renderBranch(tpl, { workItem: story, name: '' })).toBe(
      'feature/48231-show-estimated-delivery-date-on-product',
    );
    expect(renderBranch(tpl, { workItem: bug, name: '' })).toBe(
      'bugfix/48227-coupon-code-field-ignores-trailing-space',
    );
  });
  it('drops the id segment for a blank task', () => {
    expect(
      renderBranch(tpl, { workItem: null, name: 'spike new search' }),
    ).toBe('feature/spike-new-search');
  });
  it('supports templates without a type', () => {
    expect(
      renderBranch('users/dries/{id}-{slug}', { workItem: story, name: '' }),
    ).toBe('users/dries/48231-show-estimated-delivery-date-on-product');
  });
});

describe('taskSlug', () => {
  it('prefixes the id when there is a work item', () => {
    expect(taskSlug(story, '')).toBe(
      '48231-show-estimated-delivery-date-on-product',
    );
    expect(taskSlug(null, 'Spike: new search')).toBe('spike-new-search');
  });
});

const task: Task = {
  id: 't1',
  repoId: 'r1',
  name: '',
  workItem: story,
  slug: '48231-show-estimated-delivery-date-on',
  branch: 'feature/48231-show-estimated-delivery-date-on',
  worktreePath: '/src/webshop.worktrees/48231-show-estimated-delivery-date-on',
  baseRef: 'origin/main',
  baseSha: null,
  taskFolder: null,
  repoCommits: {},
  openPeriods: [],
  time: null,
  status: 'ready',
  setup: {
    copy: true,
    commands: ['npm ci'],
    startClaude: true,
    openShell: true,
    openCopilot: false,
    summary: null,
  },
  terminals: [],
  createdAt: '2026-10-14T09:00:00.000Z',
  finishedAt: null,
  usageSyncedAt: null,
  usageSyncError: null,
  usageCommentId: null,
  summary: null,
  pullRequest: null,
  closedTerminals: [],
  reopen: null,
  extraWorkspaces: [],
  detachedPaths: [],
  homeDropped: false,
  connectionId: null,
  mainCheckoutEdits: [],
  environment: 'development',
  environmentUntil: null,
  pendingCleanup: [],
};

describe('renderTaskMd', () => {
  it('lists the work item, branch and worktree', () => {
    const md = renderTaskMd(task);
    expect(md).toContain(
      '# User Story 48231: Show estimated delivery date on product page',
    );
    expect(md).toContain(
      '- Branch: `feature/48231-show-estimated-delivery-date-on`',
    );
    expect(md).toContain(
      '- Worktree: `/src/webshop.worktrees/48231-show-estimated-delivery-date-on`',
    );
  });
  it('uses the task name for blank tasks', () => {
    expect(
      renderTaskMd({ ...task, workItem: null, name: 'Spike new search' }),
    ).toContain('# Task: Spike new search');
  });

  const details = (over: Partial<WorkItemDetails> = {}): WorkItemDetails => ({
    fields: {
      'System.Title': 'Show estimated delivery date on product page',
      'System.WorkItemType': 'User Story',
      'System.State': 'Active',
      'System.AssignedTo': { displayName: 'Ann Smith', uniqueName: 'a@b.c' },
      'System.AreaPath': 'Shop',
      'System.IterationPath': 'Shop\\Sprint 4',
      'System.Tags': 'checkout; ux',
      'System.Description':
        '<div>Show the <b>date</b> &amp; time.</div><ul><li>One</li><li>Two</li></ul>',
      'Microsoft.VSTS.Common.AcceptanceCriteria': '<p>Date is shown</p>',
      'Custom.Customer': 'Contoso',
      'System.CreatedBy': { displayName: 'Bob Jones' },
      'System.Watermark': 99,
      'System.Rev': 7,
      'System.AuthorizedAs': { displayName: 'Ann Smith' },
      'Custom.Empty': '',
    },
    url: 'https://dev.azure.com/o/p/_workitems/edit/48231',
    links: [{ name: 'Parent', id: '48000' }],
    comments: [
      {
        author: 'Bob Jones',
        createdDate: '2026-10-01T10:00:00Z',
        text: '<p>First &lt;comment&gt;</p>',
        html: true,
      },
      {
        author: 'Ann Smith',
        createdDate: '2026-10-02T10:00:00Z',
        text: 'Second, in **markdown**',
        html: false,
      },
    ],
    ...over,
  });

  it('renders exactly as before without details', () => {
    expect(renderTaskMd(task, {}, undefined)).toBe(renderTaskMd(task));
    expect(renderTaskMd(task)).not.toContain('## Work item');
  });

  it('adds the work item fields, description and comments in order', () => {
    const md = renderTaskMd(task, {}, toItemDetails(details()));
    const order = [
      renderTaskMd(task).trimEnd(),
      '## Work item',
      '- Title: Show estimated delivery date on product page',
      '- Type: User Story',
      '- State: Active',
      '- Assigned to: Ann Smith',
      '- Area: Shop',
      '- Iteration: Shop\\Sprint 4',
      '- Tags: checkout; ux',
      '- URL: https://dev.azure.com/o/p/_workitems/edit/48231',
      '- Parent: 48000',
      '### Description',
      'Show the date & time.\n\n- One\n- Two',
      '### Acceptance criteria',
      'Date is shown',
      '### Other fields',
      '- Custom.Customer: Contoso',
      '- System.CreatedBy: Bob Jones',
      '## Comments',
      '### Bob Jones, 2026-10-01T10:00:00Z',
      'First <comment>',
      '### Ann Smith, 2026-10-02T10:00:00Z',
      'Second, in **markdown**',
    ];
    let at = 0;
    for (const part of order) {
      const i = md.indexOf(part, at);
      expect(i, part).toBeGreaterThanOrEqual(at);
      at = i + part.length;
    }
    expect(md).not.toMatch(/<\/?(div|b|p|ul|li)>/);
    expect(md).toContain('- System.CreatedBy: Bob Jones\n\n## Comments');
    expect(md).not.toContain('Watermark');
    expect(md).not.toContain('System.Rev');
    expect(md).not.toContain('AuthorizedAs');
    expect(md).not.toContain('Custom.Empty');
  });

  it('uses repro steps when there are no acceptance criteria', () => {
    const d = details();
    delete d.fields['Microsoft.VSTS.Common.AcceptanceCriteria'];
    d.fields['Microsoft.VSTS.TCM.ReproSteps'] = '<p>Click buy</p>';
    const md = renderTaskMd(task, {}, toItemDetails(d));
    expect(md).toContain('### Repro steps\n\nClick buy');
    expect(md).not.toContain('Microsoft.VSTS.TCM.ReproSteps');
  });

  it('keeps the newest comments when the work item is too big', () => {
    const comments = Array.from({ length: 300 }, (_, i) => ({
      author: 'Ann',
      createdDate: `c${i}`,
      text: 'x'.repeat(1000),
      html: false,
    }));
    const md = renderTaskMd(task, {}, toItemDetails(details({ comments })));
    expect(md.length).toBeLessThan(210_000);
    expect(md).toContain('### Ann, c299');
    expect(md).not.toContain('### Ann, c0\n');
    expect(md).toMatch(/\d+ older comments left out/);
  });
});

describe('other repos', () => {
  const extra = {
    id: 'w2',
    repoId: 'api',
    branch: task.branch,
    worktreePath: '/src/api.worktrees/x',
    baseRef: 'origin/main',
    baseSha: null,
    source: 'detected' as const,
    summary: null,
    pullRequest: null,
    reopen: null,
    dropped: false,
  };
  it('tells Claude how to make a worktree elsewhere', () => {
    const t = { ...task, slug: '42-x', branch: 'feature/42-x' };
    expect(
      claudeContext(t).startsWith('This folder is a Shellie task for '),
    ).toBe(true);
    expect(claudeContext(t)).toContain(
      'worktree add <repo>.worktrees/42-x -b feature/42-x <base>',
    );
  });
  it('lists every workspace in task.md', () => {
    const md = renderTaskMd(
      { ...task, extraWorkspaces: [extra] },
      {
        api: '/src/api',
      },
    );
    expect(md).toContain('`/src/api`');
    expect(md).toContain('## Workspaces');
    expect(md).toContain('/src/api.worktrees/x');
    expect(md).toContain('worktree add <repo>.worktrees/');
    expect(renderTaskMd(task)).not.toContain('## Workspaces');
  });
});

describe('claudeContext', () => {
  it('names the work item, points at the task file and says to wait for the user', () => {
    expect(claudeContext(task)).toContain(
      "This folder is a Shellie task for User Story 48231: Show estimated delivery date on product page. The details are in .shellie/task.md. Do not start on the task by yourself: wait for the user's instructions.",
    );
    expect(claudeContext({ ...task, workItem: null, name: 'Spike' })).toContain(
      'Shellie task for Task: Spike.',
    );
  });
  it('names the task file by its absolute path for a task with a task folder', () => {
    const folder = '/data/workspaces/shellie/tasks/48231-x';
    const text = claudeContext({
      ...task,
      taskFolder: folder,
      dreamBriefing: 'x',
    });
    const file = `${folder}/.shellie/task.md`;
    expect(text).toContain(`The details are in ${file}.`);
    expect(text).toContain(`described under Dream in ${file}.`);
    expect(text).not.toMatch(/in \.shellie\/task\.md/);
    // A Windows folder keeps its own separators.
    expect(
      claudeContext({
        ...task,
        taskFolder: 'C:\\data\\workspaces\\p\\tasks\\t',
      }),
    ).toContain(
      'The details are in C:\\data\\workspaces\\p\\tasks\\t\\.shellie\\task.md.',
    );
    // Without a task folder it stays relative.
    expect(claudeContext({ ...task, taskFolder: null })).toContain(
      'The details are in .shellie/task.md.',
    );
  });
  it('points a task without a repo but with a task folder at its absolute task file', () => {
    const text = claudeContext(
      { ...task, repoId: null, taskFolder: '/d/workspaces/p/tasks/t' },
      undefined,
      { name: 'Acme', path: '/b' },
    );
    expect(text).toContain(
      'The details are in /d/workspaces/p/tasks/t/.shellie/task.md.',
    );
    expect(text).toContain(
      'The Context section of /d/workspaces/p/tasks/t/.shellie/task.md lists',
    );
  });
});

describe('claudeContext and shellie run', () => {
  const t = {
    workItem: null,
    name: 'Spike',
    branch: 'feature/spike',
    slug: 'spike',
  };
  it('names the commands that run with secrets when the repo has some', () => {
    expect(claudeContext(t, ['dev', 'setup'])).toContain(
      "Commands that need this project's secrets (the dev server) run through `shellie run <name>`; available: dev, setup. Run tests directly in your shell, never through shellie run. Plain commands in your shell run without secrets.",
    );
  });
  it('stays as it was without stored secrets', () => {
    expect(claudeContext(t, undefined)).toBe(claudeContext(t));
    expect(claudeContext(t, [])).toBe(claudeContext(t));
    expect(claudeContext(t)).not.toContain('shellie run');
  });
});

describe('claudeContext and the brain', () => {
  const t = {
    workItem: null,
    name: 'Spike',
    branch: 'feature/spike',
    slug: 'spike',
  };
  const brain = { name: 'Wiki', path: '/b' };
  it('tells Claude where the brain is and to use it when the work touches it, with or without a repo', () => {
    for (const task of [t, { ...t, repoId: null }]) {
      const text = claudeContext(task, undefined, brain);
      expect(text).toContain(
        "The project's brain (Wiki) is at /b, read-only: what the project knows that the code does not say",
      );
      expect(text).toContain(
        'Do not read the brain up front: use it when the work or a question touches what a page covers, and then only the pages that matter. Cite the file paths',
      );
      // No brain agent was given: none is named.
      expect(text).not.toContain('agent:');
      expect(text).not.toContain('ask the');
      // The Windows start command quotes the prompt; these would break it.
      expect(text).not.toMatch(/["`]/);
    }
    expect(claudeContext(t, ['dev'], brain)).toContain('shellie run');
  });
  it('names the brain agent when the tab has one', () => {
    const text = claudeContext(t, undefined, {
      ...brain,
      agent: 'shellie:brain',
    });
    expect(text).toContain(
      'For a question the brain may answer, ask the shellie:brain agent: it reads the brain for you and answers with the file paths it used.',
    );
    expect(text).not.toMatch(/["`]/);
  });
  it('stays as it was without a brain', () => {
    expect(claudeContext(t, undefined, undefined)).toBe(claudeContext(t));
    expect(claudeContext(t)).not.toContain('index.md');
    expect(claudeContext({ ...t, repoId: null })).not.toContain('index.md');
  });
});

describe('a task made from a dream', () => {
  const briefing = '## Dream\n\nThis task was made from a Shellie dream.\n';
  it('has the briefing in task.md, after the task and before the work item', () => {
    const md = renderTaskMd({ ...task, dreamBriefing: briefing });
    expect(md).toContain(briefing);
    expect(md.indexOf('## Dream')).toBeGreaterThan(md.indexOf('- Branch:'));
    expect(renderTaskMd(task)).not.toContain('Dream');
  });
  it('tells the agent the dream is described in task.md, without its text, quotes or backticks', () => {
    const c = claudeContext({ ...task, dreamBriefing: briefing });
    expect(c).toContain(
      'This task was made from a Shellie dream: its branch already holds proposed changes to the skills and rules of this repo, described under Dream in .shellie/task.md.',
    );
    expect(c).toContain("wait for the user's instructions");
    expect(c).not.toMatch(/["`]/);
    expect(claudeContext(task)).not.toContain('dream');
  });
});

describe('itemPartOf', () => {
  it('gives the work item with its comments, without the head and the brain', () => {
    const item =
      '## Work item\n\n### Description\n\nMade up.\n\n## Context: mine\n\n## Comments\n\nMore.';
    expect(
      itemPartOf(`# Task\n\nNotes.\n\n${item}\n\n## Context: Shop\n\nA way.\n`),
    ).toBe(`${item}\n`);
    expect(itemPartOf(`# Task\n\n## Work item\n\nText`)).toBe(
      '## Work item\n\nText',
    );
    expect(itemPartOf('# Task\n\n## Context: Shop\n')).toBe('');
  });
});

describe('withItemState', () => {
  it('sets the State line of the work item section and leaves the rest', () => {
    const details = {
      title: 'T',
      place: null,
      headline: [
        { label: 'Title', value: 'T' },
        { label: 'State', value: 'To Do' },
      ],
      texts: [],
      other: [],
      url: null,
      links: [],
      comments: [],
    };
    const md = renderTaskMd(task, {}, withItemState(details, 'Doing'));
    expect(md).toContain('- State: Doing');
    expect(md).not.toContain('To Do');
    expect(md).toContain('- Title: T');
  });
});

describe('the brief of a task folder (project step 3)', () => {
  const folder = '/data/workspaces/acme/tasks/48231-x';
  const ft: Task = {
    ...task,
    taskFolder: folder,
    worktreePath: `${folder}/web`,
  };
  const SENTENCE =
    "Read other repositories at their folder below. To change one, run `shellie use <repo>`; it makes a worktree in this task's folder and prints its path. Never edit a repository's own folder or Shellie's clones.";
  const three: BriefRepository[] = [
    {
      repoId: 'r-web',
      name: 'web',
      role: 'work',
      line: 'The shop.',
      relations: ['Calls api'],
      readAt: '/data/workspaces/acme/repos/web',
      worktree: `${folder}/web`,
      commit: 'c'.repeat(40),
    },
    {
      repoId: 'r-api',
      name: 'api',
      role: 'work',
      line: 'The orders API.',
      relations: [],
      readAt: '/data/workspaces/acme/repos/api',
      worktree: null,
      commit: 'a'.repeat(40),
    },
    {
      repoId: 'r-docs',
      name: 'docs',
      role: 'reference',
      line: 'How to use the API.',
      relations: ['Shows how to use api'],
      readAt: '/home/me/docs',
      worktree: null,
      commit: 'b'.repeat(40),
    },
  ];

  it('an old task keeps its brief byte for byte', () => {
    expect(renderTaskMd(task)).toBe(
      [
        '# User Story 48231: Show estimated delivery date on product page',
        '',
        '- Branch: `feature/48231-show-estimated-delivery-date-on`',
        '- Base: `origin/main`',
        '- Worktree: `/src/webshop.worktrees/48231-show-estimated-delivery-date-on`',
        '- Created: 2026-10-14T09:00:00.000Z',
        '',
        "If this task needs changes in another repository, do not edit that repository's main checkout. Create a worktree there on this task's branch: git -C <repo> worktree add <repo>.worktrees/48231-show-estimated-delivery-date-on -b feature/48231-show-estimated-delivery-date-on <base> (use the repo's default branch as base, from origin when it exists). Shellie picks it up automatically.",
        '',
        'This file is written by Shellie and excluded from git. Put notes for the task here.',
        '',
      ].join('\n'),
    );
    // Repositories given to an old task change nothing.
    expect(renderTaskMd(task, {}, undefined, three)).toBe(renderTaskMd(task));
  });

  it('replaces the worktree sentence with shellie use for a task folder, without "below" when nothing is listed', () => {
    const md = renderTaskMd(ft);
    expect(md).toContain(
      "To change another repository of the project, run `shellie use <repo>`; it makes a worktree in this task's folder and prints its path. Never edit a repository's own folder or Shellie's clones.",
    );
    expect(md).not.toContain('below');
    expect(renderTaskMd(ft, {}, undefined, [])).not.toContain('below');
    expect(md).not.toContain('worktree add');
    expect(md).not.toContain('## Repositories');
  });

  it("lists the project's repositories with role, line, relations, read folder, commit and worktree, before the note", () => {
    const md = renderTaskMd(ft, {}, undefined, three);
    expect(md).toContain(
      [
        SENTENCE,
        '',
        '## Repositories',
        '',
        '- web (work, in this task): The shop.',
        `  - Worktree: \`${folder}/web\``,
        `  - Read at \`/data/workspaces/acme/repos/web\`, commit \`${'c'.repeat(40)}\``,
        '  - Calls api',
        '- api (work): The orders API.',
        `  - Read at \`/data/workspaces/acme/repos/api\`, commit \`${'a'.repeat(40)}\``,
        '- docs (reference): How to use the API.',
        `  - Read at \`/home/me/docs\`, commit \`${'b'.repeat(40)}\``,
        '  - Shows how to use api',
        '',
        'This file is written by Shellie. Put notes for the task here.',
        '',
      ].join('\n'),
    );
    // task.md is outside every repository: git never sees it.
    expect(md).not.toContain('excluded from git');
  });

  it("rewrites a task folder's brief that still has the older note to the new one, keeping what follows", () => {
    const head = renderTaskMd(ft);
    const old = `${head.replace('This file is written by Shellie. Put notes', 'This file is written by Shellie and excluded from git. Put notes')}\nmy notes\n`;
    const next = rewriteBriefHead(old, head, [
      TASK_MD_NOTE,
      NO_REPO_TASK_MD_NOTE,
    ]);
    expect(next).toBe(`${head}\nmy notes\n`);
  });

  it('lists repositories by name only when the project has no pages, and says when one is not here', () => {
    const md = renderTaskMd(ft, {}, undefined, [
      {
        repoId: 'r-api',
        name: 'api',
        role: null,
        line: null,
        relations: [],
        readAt: '/data/workspaces/acme/repos/api',
        worktree: null,
        commit: 'a'.repeat(40),
      },
      {
        repoId: 'page:github.com/acme/gone',
        name: 'gone',
        role: 'work',
        line: null,
        relations: [],
        readAt: '',
        worktree: null,
        commit: null,
      },
    ]);
    expect(md).toContain(
      [
        '- api',
        `  - Read at \`/data/workspaces/acme/repos/api\`, commit \`${'a'.repeat(40)}\``,
        '- gone (work)',
        '  - Not on this computer. Fetch it in the Project view.',
      ].join('\n'),
    );
  });

  it('gives a task folder task without a repository the sentence and the list too', () => {
    const md = renderTaskMd(
      { ...ft, repoId: null, worktreePath: folder, branch: '' },
      {},
      undefined,
      three.slice(1),
    );
    expect(md).toContain('(no repo)');
    expect(md).toContain(SENTENCE);
    expect(md.indexOf('## Repositories')).toBeLessThan(
      md.indexOf(
        'This file is written by Shellie. Put notes for the task here.',
      ),
    );
    // Without a task folder, a task without a repo is as before.
    expect(
      renderTaskMd({ ...task, repoId: null, worktreePath: '/s' }),
    ).not.toContain('shellie use');
  });

  it('tells the agent in its start text to read repositories from the brief and use shellie use, without backticks', () => {
    const c = claudeContext(ft);
    expect(c).toContain(
      `Read other repositories at their folder listed in ${folder}/.shellie/task.md. To change one, run shellie use followed by the repository's name; it makes a worktree in this task's folder and prints its path. Never edit a repository's own folder or Shellie's clones.`,
    );
    expect(c).not.toContain('worktree add');
    expect(c).not.toMatch(/["`]/);
    const none = claudeContext({ ...ft, repoId: null });
    expect(none).toContain("run shellie use followed by the repository's name");
    // A Windows start command would drop <repo> when quoting it.
    expect(c).not.toMatch(/[<>]/);
    // An old task keeps the worktree sentence word for word.
    expect(claudeContext(task)).toContain(
      "If this task needs changes in another repository, do not edit that repository's main checkout. Create a worktree there on this task's branch: git -C <repo> worktree add <repo>.worktrees/48231-show-estimated-delivery-date-on -b feature/48231-show-estimated-delivery-date-on <base> (use the repo's default branch as base, from origin when it exists). Shellie picks it up automatically.",
    );
    expect(claudeContext({ ...task, repoId: null })).not.toContain(
      'shellie use',
    );
  });
});
