// The order in which a new task is set up: its steps, what the tracker is asked and when, the tabs, and when the
// windows hear that it ended.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { CreateTaskInput, SetupEvent, Task } from '../../shared/types';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { echoCmd } from '../test-helpers/shell';
import { adoClientOf } from '../test-helpers/trackerParts';
import {
  brainServices,
  harness,
  routeHealthyOrg,
  telemetryEvents,
} from './handlersHarness';

/** A connected repository whose project has a brain; `log` gets every step, tracker call, tab and end in order. */
async function setup() {
  const log: string[] = [];
  const b = await brainServices();
  const events = telemetryEvents();
  const hx = await harness(fakeCrypto(), {
    brain: b.brain,
    telemetry: events.telemetry,
  });
  routeHealthyOrg(hx.server);
  const c = await hx.h['connections:save']({
    organizationUrl: `${hx.server.url}/unreliablewitness`,
    project: 'Shellie',
    pat: 'p',
  });
  await hx.connections.setStatus(c.id, 'ok', 'Me', 'me@example.com');
  await hx.h['repos:setConnection'](hx.added.id, c.id);
  await b.add({ connectionId: c.id, project: 'Shellie', index: '# Index' });
  const client = adoClientOf(hx.services.trackers, c.id);
  const logged = <T>(name: string, value: T) =>
    vi.fn(async () => {
      log.push(name);
      return value;
    });
  Object.assign(client, {
    workItemForStart: logged('tracker: item', {
      type: 'Task',
      state: 'To Do',
      assignedTo: null,
    }),
    typeStates: logged('tracker: states', [
      { name: 'To Do', category: 'Proposed' },
      { name: 'Doing', category: 'InProgress' },
    ]),
    workItemDetails: logged('tracker: details', {
      fields: {
        'System.Title': 'Show estimated delivery date',
        'System.State': 'To Do',
      },
      url: null,
      links: [],
      comments: [],
    }),
    updateWorkItem: logged('tracker: update', undefined),
  });
  vi.spyOn(hx.terminals, 'spawn').mockImplementation(async (o) => {
    const def = task().terminals.find((t) => t.id === o.id);
    log.push(`tab spawned, listed: ${Boolean(def)}`);
  });
  const task = (): Task => hx.store.state.tasks[0];
  const kinds: string[] = [];
  const broadcast = hx.services.broadcast;
  hx.services.broadcast = (event, payload) => {
    if (event === 'setup') {
      const e = payload as SetupEvent;
      if (e.type === 'step' && e.status !== 'running')
        log.push(`step ${e.index} ${e.status}`);
      if (e.type === 'finished') {
        log.push(`finished ${e.ok}, task ${task().status}`);
      }
    }
    broadcast(event, payload);
  };
  const create = async (over: Partial<CreateTaskInput> = {}) => {
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input(over));
    log.push(`created ${t.status}`);
    await done;
    const state = await hx.h['tasks:setupState'](t.id);
    kinds.splice(0, 99, ...(state?.steps ?? []).map((s) => s.def.kind));
    return t;
  };
  /** The log without what runs beside the setup in no fixed order: the reads for the plan come first, in any order. */
  const parts = () => {
    const at = log.findIndex((l) => l.startsWith('step '));
    const plan = log.slice(0, at).filter((l) => l.startsWith('tracker'));
    return { plan: plan.sort(), run: log.slice(at) };
  };
  return { hx, log, kinds, create, parts, task, events };
}

describe('setting up a new task', () => {
  it('reads the item for the plan, starts it third, then files, context, tabs and the end', async () => {
    const x = await setup();
    const t = await x.create({ commands: [echoCmd('hi')] });
    expect(x.kinds).toEqual([
      'fetch',
      'worktree',
      'work-item',
      'copy',
      'task-file',
      'brain',
      'terminals',
    ]);
    const { plan, run } = x.parts();
    expect(plan).toEqual([
      'tracker: details',
      'tracker: item',
      'tracker: states',
    ]);
    expect(run.filter((l) => !l.startsWith('created'))).toEqual([
      'step 0 done',
      'step 1 done',
      'tracker: update',
      'step 2 done',
      'step 3 done',
      'step 4 done',
      'step 5 done',
      'tab spawned, listed: false',
      'tab spawned, listed: false',
      'step 6 done',
      'finished true, task ready',
    ]);
    expect(x.task().terminals.map((d) => d.kind)).toEqual(['shell', 'run']);
    expect(x.task().terminals[1]).toMatchObject({
      label: 'Setup',
      setupCommands: [echoCmd('hi')],
    });
    expect(existsSync(path.join(t.worktreePath, '.shellie', 'task.md'))).toBe(
      true,
    );
    // The claim is free once the windows hear that the setup ended.
    await x.hx.h['tasks:discard'](t.id, true);
    expect(x.events.named('task.created')).toHaveLength(1);
    expect(x.events.named('setup.finished')).toMatchObject([
      ['setup.finished', { ok: true, retry: false, failedStep: 'none' }, {}],
    ]);
    expect(x.events.named('workitem.startUpdated')).toMatchObject([
      ['workitem.startUpdated', { moved: true, assigned: true }, undefined],
    ]);
  });

  it('does not start the item again on a retry, and reads it only for the plan', async () => {
    const x = await setup();
    x.hx.failSetup();
    const t = await x.create();
    expect(x.log.at(-1)).toBe('finished false, task setup-failed');
    expect(x.log).toContain('tracker: update');
    x.log.length = 0;
    x.hx.fixSetup();
    const done = x.hx.setupDone();
    await x.hx.h['tasks:retrySetup'](t.id);
    await done;
    expect(x.log).not.toContain('tracker: update');
    expect(x.parts().plan).toEqual([
      'tracker: details',
      'tracker: item',
      'tracker: states',
    ]);
    expect(x.log.at(-1)).toBe('finished true, task ready');
  });

  it('asks the tracker for nothing when the task has no repository', async () => {
    const x = await setup();
    await x.create({ repoId: null, branch: '', baseRef: '' });
    expect(x.kinds).toEqual(['worktree', 'task-file', 'terminals']);
    expect(x.log.filter((l) => l.startsWith('tracker'))).toEqual([]);
    expect(x.log.at(-1)).toBe('finished true, task ready');
  });
});
