import { describe, expect, it } from 'vitest';
import type { StateCategory } from '../../shared/tracker';
import { planStartUpdate } from './workItemStart';

/** Azure DevOps, as every test before GitHub. */
type Args = Parameters<typeof planStartUpdate>;
const plan = (current: Args[0], states: Args[1], s: Args[2], user: Args[3]) =>
  planStartUpdate(current, states, s, user, 'azure-devops');

const states: { name: string; category: StateCategory }[] = [
  { name: 'New', category: 'todo' },
  { name: 'Approved', category: 'todo' },
  { name: 'Committed', category: 'doing' },
  { name: 'In Progress', category: 'doing' },
  { name: 'Ready for validation', category: 'review' },
  { name: 'Done', category: 'done' },
];
const on = { moveToInProgress: true, assignToMe: true, stateOverrides: {} };
const cur = (state: string, assignedTo: string | null = null) => ({
  type: 'Task',
  state,
  assignedTo,
});

describe('planStartUpdate', () => {
  it('moves a proposed item to the first In Progress state and assigns it', () => {
    expect(plan(cur('New'), states, on, 'me@x.com')).toEqual({
      state: 'Committed',
      assignTo: 'me@x.com',
      detail: 'New → Committed, assigned to you',
    });
  });
  it('honours a per-type override that exists', () => {
    const s = { ...on, stateOverrides: { Task: 'In Progress' } };
    expect(plan(cur('New', 'Someone'), states, s, 'me').state).toBe(
      'In Progress',
    );
  });
  it('falls back to the default when the override is not a state of the type', () => {
    const s = { ...on, stateOverrides: { Task: 'Doing' } };
    expect(plan(cur('New', 'Someone'), states, s, 'me').state).toBe(
      'Committed',
    );
  });
  it('never moves an item that is already in progress or further', () => {
    expect(plan(cur('In Progress', 'A'), states, on, 'me')).toEqual({
      state: null,
      assignTo: null,
      detail: 'Already in progress',
    });
    expect(
      plan(cur('Ready for validation', 'A'), states, on, 'me').detail,
    ).toBe('No change (Ready for validation)');
    expect(plan(cur('Done', 'A'), states, on, 'me').state).toBeNull();
  });
  it('assigns without moving when already in progress and unassigned', () => {
    expect(plan(cur('In Progress'), states, on, 'me')).toEqual({
      state: null,
      assignTo: 'me',
      detail: 'Assigned to you',
    });
  });
  it('respects the toggles and a missing user', () => {
    const off = { ...on, moveToInProgress: false, assignToMe: false };
    expect(plan(cur('New'), states, off, 'me')).toEqual({
      state: null,
      assignTo: null,
      detail: 'No change',
    });
    expect(plan(cur('New'), states, on, null).assignTo).toBeNull();
  });
  it('does not move when the type has no In Progress state', () => {
    const only: typeof states = [
      { name: 'New', category: 'todo' },
      { name: 'Done', category: 'done' },
    ];
    expect(plan(cur('New', 'A'), only, on, 'me').detail).toBe(
      'No In Progress state for Task',
    );
  });
});

describe('planStartUpdate with a state in review', () => {
  it('leaves a state in review alone', () => {
    const result = plan(
      { type: 'Bug', state: 'Resolved', assignedTo: 'me' },
      [
        { name: 'Resolved', category: 'review' },
        { name: 'Active', category: 'doing' },
      ],
      { moveToInProgress: true, assignToMe: true, stateOverrides: {} },
      'me',
    );
    expect(result).toMatchObject({
      state: null,
      detail: 'No change (Resolved)',
    });
  });
  it('does not take a review state as the override target', () => {
    const result = plan(
      { type: 'Bug', state: 'New', assignedTo: 'me' },
      [
        { name: 'New', category: 'todo' },
        { name: 'Resolved', category: 'review' },
        { name: 'Active', category: 'doing' },
      ],
      {
        moveToInProgress: true,
        assignToMe: false,
        stateOverrides: { Bug: 'Resolved' },
      },
      null,
    );
    expect(result.state).toBe('Active');
  });
});

describe('planStartUpdate for GitHub', () => {
  const board: { name: string; category: StateCategory }[] = [
    { name: 'Todo', category: 'todo' },
    { name: 'Ready', category: 'todo' },
    { name: 'Doing now', category: 'doing' },
    { name: 'in progress', category: 'doing' },
    { name: 'In review', category: 'review' },
    { name: 'Done', category: 'done' },
  ];
  const issue = (state: string, assignedTo: string | null = null) => ({
    type: 'Issue',
    state,
    assignedTo,
  });
  const gh = (
    current: ReturnType<typeof issue>,
    stateOverrides: Record<string, string> = {},
    states = board,
  ) =>
    planStartUpdate(
      current,
      states,
      { moveToInProgress: true, assignToMe: true, stateOverrides },
      'octocat',
      'github',
    );

  it('moves to the option named In Progress, in any casing, and assigns the login', () => {
    expect(gh(issue('Todo'))).toEqual({
      state: 'in progress',
      assignTo: 'octocat',
      detail: 'Todo → in progress, assigned to you',
    });
  });
  it('takes an override that names an option, even one that reads as to do', () => {
    expect(gh(issue('Todo', 'a'), { Issue: 'Ready' }).state).toBe('Ready');
  });
  it('ignores an override that is done or not on the board', () => {
    expect(gh(issue('Todo', 'a'), { Issue: 'Done' }).state).toBe('in progress');
    expect(gh(issue('Todo', 'a'), { Issue: 'Gone' }).state).toBe('in progress');
  });
  it('takes the first doing option without one named In Progress', () => {
    const states = board.filter((s) => s.name !== 'in progress');
    expect(gh(issue('Todo', 'a'), {}, states).state).toBe('Doing now');
  });
  it('treats an issue not on the board (Open) as to do', () => {
    expect(gh(issue('Open', 'a')).state).toBe('in progress');
  });
  it('does not move an issue already in progress or in review', () => {
    expect(gh(issue('Doing now', 'a'))).toEqual({
      state: null,
      assignTo: null,
      detail: 'Already in progress',
    });
    expect(gh(issue('In review', 'a')).state).toBeNull();
  });
  it('moves nothing without a board', () => {
    expect(gh(issue('Open', 'a'), {}, [])).toMatchObject({ state: null });
  });
});
