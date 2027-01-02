import { describe, expect, it } from 'vitest';
import { codexCommandSays, isFullCommand } from './codexAccess';
import { TaskSchema } from './types';

describe('codexCommandSays', () => {
  it.each([
    [undefined, null],
    ['codex --search', null],
    ['codex -s workspace-write', 'level'],
    ['codex --yolo', 'level'],
    ['codex -c sandbox_mode=read-only', 'level'],
    ['codex -c sandbox_workspace_write.network_access=true', 'change'],
    ['codex -p mine', 'profile'],
    ['codex --profile=mine --yolo', 'profile'],
  ])('%s: %s', (own, says) => expect(codexCommandSays(own)).toBe(says));
});

describe('isFullCommand', () => {
  it.each([
    ['codex --sandbox danger-full-access', true],
    ['codex --yolo', true],
    ['codex --dangerously-bypass-approvals-and-sandbox', true],
    ['codex -c default_permissions=":danger-full-access"', true],
    ['codex --sandbox workspace-write', false],
    [undefined, false],
  ])('%s: %s', (own, full) => expect(isFullCommand(own)).toBe(full));
});

describe('a task’s Codex access', () => {
  it('that only a newer Shellie knows reads as none, and the task stays', () => {
    const access = TaskSchema.shape.codexAccess;
    expect(access.parse('network')).toBe('network');
    expect(access.parse('everything')).toBeUndefined();
  });
});
