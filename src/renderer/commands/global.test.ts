import { beforeEach, describe, expect, it } from 'vitest';
import type { Connection, TaskView } from '../../shared/types';
import { useStore } from '../store';
import { globalCommands } from './global';

const connection = (id: string, project: string) =>
  ({ id, name: 'acme', project, status: 'ok' }) as unknown as Connection;
const task = (over: Partial<TaskView>) =>
  ({
    id: 't',
    name: 'Rome invoices',
    status: 'ready',
    createdAt: '2026-11-01T09:00:00.000Z',
    connectionId: 'c1',
    repoId: null,
    terminals: [],
    workItem: null,
    ...over,
  }) as unknown as TaskView;

const commands = () => globalCommands(useStore.getState());
const ids = () => commands().map((c) => c.id);

describe('globalCommands', () => {
  beforeEach(() => {
    useStore.setState({
      screen: { kind: 'home' },
      connections: [connection('c1', 'Rome')],
      connectionId: 'c1',
      repos: [],
      tasks: [],
      selectedTaskId: null,
    });
  });

  it('gives the big places a key with Shift, each its own', () => {
    const keyed = commands().filter((c) => c.shortcut);
    expect(
      Object.fromEntries(keyed.map((c) => [c.id, c.shortcut!.code])),
    ).toEqual({
      'goto.project': 'KeyH',
      'goto.sprint': 'KeyS',
      'goto.week': 'KeyW',
      'goto.newTask': 'KeyN',
      'app.focus': 'KeyF',
    });
    expect(keyed.every((c) => c.shortcut!.shift)).toBe(true);
    // Not the keys taken elsewhere: the palette (P), a task's Docs (D), Brain and the project's brain (B), Dreams (M).
    const codes = [
      ...keyed.map((c) => c.shortcut!.code),
      'KeyP',
      'KeyD',
      'KeyB',
      'KeyM',
    ];
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('offers the places', () => {
    expect(ids()).toEqual(
      expect.arrayContaining([
        'goto.home',
        'goto.sprint',
        'goto.week',
        'goto.cost',
        'goto.project',
        'goto.bots',
        'goto.settings',
        'goto.newTask',
        'goto.secrets',
        'app.focus',
        'app.nav',
        'app.getStarted',
      ]),
    );
  });

  it('goes to the project’s Home and to My work, and finds both under their old names', () => {
    const of = (id: string) => commands().find((c) => c.id === id)!;
    expect(of('goto.home').title).toBe('My work');
    expect(of('goto.home').keywords).toContain('dashboard');
    expect(of('goto.project').title).toBe('Home');
    expect(of('goto.project').keywords).toContain('overview');
    of('goto.project').run();
    expect(useStore.getState().screen).toEqual({ kind: 'project' });
    of('goto.home').run();
    expect(useStore.getState().screen).toEqual({ kind: 'home' });
  });

  it('adds a project, with one and without, found by what people call it', () => {
    for (const connections of [[connection('c1', 'Rome')], []]) {
      useStore.setState({ connections, screen: { kind: 'home' } });
      const add = commands().find((c) => c.id === 'goto.addProject')!;
      expect(add.title).toBe('Add project');
      expect(add.keywords).toEqual(
        expect.arrayContaining(['repository', 'connect']),
      );
      add.run();
      expect(useStore.getState().screen).toEqual({
        kind: 'add-project',
        returnTo: { kind: 'home' },
      });
    }
  });

  it('starts a blank task', () => {
    const command = commands().find((c) => c.id === 'tasks.blank')!;
    expect(command.title).toBe('Start a blank task');
    // No repository: New task opens on Blank.
    void command.run();
    expect(useStore.getState().screen).toMatchObject({
      kind: 'new-task',
      blank: true,
    });
  });

  it('goes where a place command says', () => {
    commands()
      .find((c) => c.id === 'goto.sprint')
      ?.run();
    expect(useStore.getState().screen.kind).toBe('sprint');
  });

  it('names the Sprint place Issues for a GitHub project without sprints', () => {
    const title = () => commands().find((c) => c.id === 'goto.sprint')?.title;
    expect(title()).toBe('Sprint');
    useStore.setState({
      connections: [
        {
          ...connection('c1', 'Rome'),
          provider: 'github',
          github: { owner: 'acme', ownerKind: 'user', board: null },
        } as Connection,
      ],
    });
    expect(title()).toBe('Issues');
    useStore.setState({
      connections: [
        {
          ...connection('c1', 'Rome'),
          provider: 'github',
          github: {
            owner: 'acme',
            ownerKind: 'organization',
            board: {
              number: 3,
              id: 'PVT',
              title: 'Shellie Test',
              statusFieldId: 'F_status',
              iterationFieldId: 'F_iter',
            },
          },
        } as Connection,
      ],
    });
    expect(title()).toBe('Sprint');
  });

  it('goes to the project’s bots', () => {
    commands()
      .find((c) => c.id === 'goto.bots')
      ?.run();
    expect(useStore.getState().screen.kind).toBe('bots');
  });

  it('has no Project and no switch without a second connection', () => {
    expect(ids().some((id) => id.startsWith('goto.connection.'))).toBe(false);
    useStore.setState({ connections: [], connectionId: null });
    expect(ids()).not.toContain('goto.project');
    expect(ids()).not.toContain('goto.bots');
  });

  it('switches to the other project and stays on a page that follows it', () => {
    useStore.setState({
      connections: [connection('c1', 'Rome'), connection('c2', 'Oslo')],
      screen: { kind: 'sprint' },
    });
    const switches = commands().filter((c) =>
      c.id.startsWith('goto.connection.'),
    );
    expect(switches.map((c) => c.title)).toEqual([
      'Switch to project acme/Oslo',
    ]);
    switches[0].run();
    expect(useStore.getState().connectionId).toBe('c2');
    expect(useStore.getState().screen.kind).toBe('sprint');
  });

  it('goes to the other project’s Home on a switch from a page of the project left behind', () => {
    useStore.setState({
      connections: [connection('c1', 'Rome'), connection('c2', 'Oslo')],
      screen: { kind: 'brain', brainId: 'b1' },
    });
    commands()
      .find((c) => c.id.startsWith('goto.connection.'))
      ?.run();
    expect(useStore.getState().screen).toEqual({ kind: 'project' });
  });

  it('Next project goes round the projects, and is not there with one', () => {
    expect(ids()).not.toContain('goto.nextProject');
    useStore.setState({
      connections: [connection('c1', 'Rome'), connection('c2', 'Oslo')],
      connectionId: 'c1',
      screen: { kind: 'home' },
    });
    const next = () =>
      commands()
        .find((c) => c.id === 'goto.nextProject')
        ?.run();
    next();
    expect(useStore.getState().connectionId).toBe('c2');
    next();
    expect(useStore.getState().connectionId).toBe('c1');
  });

  it("lists the active project's open tasks, newest first", () => {
    useStore.setState({
      connections: [connection('c1', 'Rome'), connection('c2', 'Oslo')],
      tasks: [
        task({
          id: 'old',
          name: 'Older',
          createdAt: '2026-11-01T09:00:00.000Z',
        }),
        task({
          id: 'new',
          name: 'Newer',
          createdAt: '2026-11-02T09:00:00.000Z',
        }),
        task({ id: 'done', name: 'Done one', status: 'done' }),
        task({ id: 'other', name: 'Elsewhere', connectionId: 'c2' }),
      ],
    });
    const tasks = commands().filter((c) => c.group === 'tasks');
    expect(tasks.map((c) => c.title)).toEqual(['Task Newer', 'Task Older']);
    tasks[1].run();
    expect(useStore.getState().selectedTaskId).toBe('old');
  });

  it('names a task by its work item', () => {
    useStore.setState({
      tasks: [
        task({
          workItem: { id: 412, title: 'Fix login redirect' },
        } as unknown as Partial<TaskView>),
      ],
    });
    expect(commands().find((c) => c.group === 'tasks')?.title).toBe(
      'Task 412: Fix login redirect',
    );
  });

  it('keeps names out of ids', () => {
    useStore.setState({
      connections: [connection('c1', 'Rome'), connection('c2', 'Oslo')],
      tasks: [task({ id: 'x', name: 'Rome invoices' })],
    });
    expect(ids().join(' ')).not.toMatch(/Rome|Oslo|acme|invoices/i);
  });
});
