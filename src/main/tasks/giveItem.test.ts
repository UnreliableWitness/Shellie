import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { harness, routeHealthyOrg } from '../ipc/handlersHarness';

it('gives a blank task an item through the app: started on the tracker, in task.md, and its cost asked to move', async () => {
  const ledgerPass = vi.fn(async () => {});
  const hx = await harness(undefined, { ledgerPass });
  routeHealthyOrg(hx.server);
  const org = '/unreliablewitness';
  const c = await hx.h['connections:save']({
    organizationUrl: `${hx.server.url}${org}`,
    project: 'Shellie',
    pat: 'secret-pat',
  });
  await hx.h['repos:setConnection'](hx.added.id, c.id);
  await hx.h['repos:setWorkItemOnStart'](hx.added.id, {
    moveToInProgress: true,
    assignToMe: false,
    stateOverrides: {},
  });
  const done = hx.setupDone();
  const t = await hx.h['tasks:create'](
    hx.input({
      workItem: null,
      name: 'heisenbug',
      branch: 'feature/heisenbug',
      openShell: false,
      proposed: { branch: true },
    }),
  );
  await done;
  const fields = {
    'System.WorkItemType': 'Issue',
    'System.Title': 'Five',
    'System.State': 'To Do',
    'System.TeamProject': 'Shellie',
  };
  hx.server.route('GET', `${org}/_apis/wit/workitems/5`, {
    body: { id: 5, rev: 1, fields },
  });
  hx.server.route(
    'GET',
    `${org}/Shellie/_apis/wit/workitemtypes/Issue/states`,
    {
      body: {
        value: [
          { name: 'To Do', category: 'Proposed' },
          { name: 'Doing', category: 'InProgress' },
          { name: 'Done', category: 'Completed' },
        ],
      },
    },
  );
  hx.server.route('PATCH', `${org}/_apis/wit/workitems/5`, { body: { id: 5 } });
  const item = {
    id: '5',
    type: 'Issue',
    title: 'Five',
    url: null,
    project: 'Shellie',
  };
  const r = await hx.h['tasks:setWorkItem'](t.id, item);
  expect(r.note).toBeNull();
  expect(r.task).toMatchObject({
    name: 'heisenbug',
    branch: 'feature/heisenbug',
    workItem: item,
    itemPlace: { project: 'Shellie', workItemId: 5 },
  });
  const patch = hx.server.requests.find((q) => q.method === 'PATCH')!;
  expect(JSON.parse(patch.body)).toEqual([
    { op: 'add', path: '/fields/System.State', value: 'Doing' },
  ]);
  const brief = await fs.readFile(
    path.join(t.worktreePath, '.shellie', 'task.md'),
    'utf8',
  );
  expect(brief).toMatch(/^# Issue 5: Five\n/);
  expect(brief).toContain('- State: Doing');
  expect(ledgerPass).toHaveBeenCalled();
  expect(await hx.h['tasks:workItemFacts'](t.id, null)).toEqual({
    otherTask: null,
    earlier: [],
    hasPullRequest: false,
  });
});

it('leaves a closed item alone when the setup is tried again', async () => {
  const hx = await harness(undefined, {});
  routeHealthyOrg(hx.server);
  const org = '/unreliablewitness';
  const c = await hx.h['connections:save']({
    organizationUrl: `${hx.server.url}${org}`,
    project: 'Shellie',
    pat: 'secret-pat',
  });
  await hx.h['repos:setConnection'](hx.added.id, c.id);
  await hx.h['repos:setWorkItemOnStart'](hx.added.id, {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  });
  hx.server.route('GET', `${org}/_apis/wit/workitems/5`, {
    body: {
      id: 5,
      rev: 1,
      fields: {
        'System.WorkItemType': 'Issue',
        'System.Title': 'Five',
        'System.State': 'Done',
        'System.TeamProject': 'Shellie',
      },
    },
  });
  hx.server.route(
    'GET',
    `${org}/Shellie/_apis/wit/workitemtypes/Issue/states`,
    {
      body: {
        value: [
          { name: 'To Do', category: 'Proposed' },
          { name: 'Doing', category: 'InProgress' },
          { name: 'Done', category: 'Completed' },
        ],
      },
    },
  );
  hx.server.route('PATCH', `${org}/_apis/wit/workitems/5`, { body: { id: 5 } });
  const item = {
    id: '5',
    type: 'Issue',
    title: 'Five',
    url: null,
    project: 'Shellie',
  };
  let done = hx.setupDone();
  const t = await hx.h['tasks:create'](
    hx.input({
      workItem: null,
      name: 'heisenbug',
      branch: 'feature/heisenbug',
      openShell: false,
    }),
  );
  await done;
  await hx.h['tasks:setWorkItem'](t.id, item);
  await hx.store.update((st) => {
    st.tasks.find((x) => x.id === t.id)!.status = 'setup-failed';
  });
  done = hx.setupDone();
  await hx.h['tasks:retrySetup'](t.id);
  await done;
  expect(hx.server.requests.filter((q) => q.method === 'PATCH')).toEqual([]);
});
