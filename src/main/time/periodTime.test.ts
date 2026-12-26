import { describe, expect, it } from 'vitest';
import type { AgentTool, Interval } from '../../shared/time';
import { periodTime } from './periodTime';

const MIN = 60_000;
const T0 = Date.parse('2026-11-10T09:00:00.000Z');
const at = (min: number) => T0 + min * MIN;
const task = {
  createdAt: new Date(at(0)).toISOString(),
  finishedAt: null,
  openPeriods: [
    {
      start: new Date(at(0)).toISOString(),
      end: new Date(at(60)).toISOString(),
    },
  ],
};
const none = {
  'claude-code': [],
  'copilot-cli': [],
  opencode: [],
  codex: [],
} as Record<AgentTool, Interval[]>;

describe('periodTime', () => {
  it('counts the person’s active time inside the task’s open periods and the period asked', () => {
    const active: Interval[] = [
      [at(10), at(20)],
      // After the task was finished: dropped.
      [at(70), at(80)],
    ];
    expect(
      periodTime(task, active, none, at(0), at(120), at(200)).activeSeconds,
    ).toBe(600);
    // An interval across the period's start is clipped.
    expect(
      periodTime(task, active, none, at(15), at(120), at(200)).activeSeconds,
    ).toBe(300);
  });

  it('counts each tool’s agent time once, and never merges it with the person’s', () => {
    const t = periodTime(
      task,
      [[at(0), at(10)]],
      {
        ...none,
        'claude-code': [
          [at(0), at(10)],
          [at(5), at(15)],
        ],
        opencode: [[at(100), at(130)]],
      },
      at(0),
      at(120),
      at(200),
    );
    expect(t).toEqual({
      activeSeconds: 600,
      agentSeconds: {
        'claude-code': 900,
        'copilot-cli': 0,
        opencode: 1200,
        codex: 0,
      },
      // Five minutes of Claude Code after the person went, and all of OpenCode.
      aloneSeconds: 1500,
    });
  });
});
