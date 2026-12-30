// The tab of a build that a person has: closing it for good, and whether anybody wrote in its conversation.
import { createReadStream, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Turn } from '../sessions/sessionDigest';
import { TabActivity } from '../attention/TabActivity';
import type { TaskServices } from '../tasks/taskServices';
import { brokenRead } from '../test-helpers/brokenRead';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { sleepCmd, testPlatform } from '../test-helpers/shell';
import { connDirs, harness } from './handlersHarness';

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, createReadStream: vi.fn(fs.createReadStream) };
});

const CLOSE =
  'The terminal could not be closed. Close it, and hand it back again. If that does not help, start Shellie again.';

async function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-tab-'));
  connDirs.push(dir);
  const activity = new TabActivity(() => Date.now());
  const files = new Map<string, string>();
  const opencode = {
    has: new Set<string>(),
    turns: [] as (Turn & { at: number })[],
    fails: false,
    gone: false,
  };
  let services: TaskServices | null = null;
  const shell = () => testPlatform().shellCommand(sleepCmd(60));
  const hx = await harness(fakeCrypto(), {
    onTaskServices: (x) => (services = x),
    platform: {
      ...testPlatform(),
      claudeCommand: shell,
      opencodeCommand: shell,
    },
    tabActivity: activity,
    agentSpawned: (id) => activity.spawned(id),
    claudeSessionExists: (id) => files.has(id),
    claudeSessionFile: (id) => files.get(id) ?? null,
    opencodeSessionExists: (id) => opencode.has.has(id),
    opencodeTurnsSince: (_id, since = 0) => {
      if (opencode.fails) throw new Error('database is locked');
      if (opencode.gone) opencode.has.clear();
      return opencode.turns.filter((t) => t.at >= since);
    },
  });
  const done = hx.setupDone();
  const { id } = await hx.h['tasks:create'](
    hx.input({ workItem: null, name: 'Loose task', openShell: false }),
  );
  await done;
  /** Claude Code's transcript of a session, with a line for each turn. */
  const transcript = (session: string, turns: [string, number][]) => {
    const file = path.join(dir, `${session}.jsonl`);
    writeFileSync(
      file,
      [
        { type: 'summary', text: 'opened' },
        ...turns.map(([type, at]) => ({
          type,
          timestamp: new Date(at).toISOString(),
          message: { content: [{ type: 'text', text: 'x' }] },
        })),
      ]
        .map((l) => JSON.stringify(l))
        .join('\n'),
    );
    files.set(session, file);
  };
  if (!services) throw new Error('No task services');
  return {
    ...hx,
    time: hx.services.time,
    id,
    dir,
    activity,
    files,
    opencode,
    transcript,
    services: services as TaskServices,
    tabs: () => hx.store.state.tasks.find((t) => t.id === id)!.terminals,
  };
}

describe('closeAgentTab', () => {
  it('ends the tabs with that session, takes them off the task, and leaves the others', async () => {
    const s = await setup();
    s.transcript('s1', []);
    s.transcript('s2', []);
    const tab = await s.services.openClaude(s.id, 's1');
    const other = await s.services.openClaude(s.id, 's2');
    await s.services.closeAgentTab(s.id, 's1');
    expect(s.tabs()).toEqual([other]);
    expect(s.terminals.has(tab.id)).toBe(false);
    expect(s.terminals.isRunning(other.id)).toBe(true);
    expect(s.broadcasts).toContainEqual({
      event: 'terminal:exit',
      payload: { id: tab.id, exitCode: -1 },
    });
    await s.services.closeAgentTab(s.id, 'never');
    expect(s.tabs()).toEqual([other]);
  });

  it('ends the tabs it is given too, with a conversation of their own or none that is known', async () => {
    const s = await setup();
    const mine = await s.services.openClaude(s.id, null);
    const its = await s.services.openClaude(s.id, null);
    const open = await s.services.openOpencode(s.id, null, 'opencode/x');
    expect(open.sessionId).toBeUndefined();
    await s.services.closeAgentTab(s.id, null, [its.id, open.id, 'gone']);
    expect(s.tabs()).toEqual([mine]);
    expect(s.terminals.has(its.id)).toBe(false);
    expect(s.terminals.has(open.id)).toBe(false);
    expect(s.terminals.isRunning(mine.id)).toBe(true);
  });

  it('says no when its process stays, keeps the tab on the task, and can be asked again', async () => {
    const s = await setup();
    s.transcript('s1', []);
    const tab = await s.services.openClaude(s.id, 's1');
    const end = vi.spyOn(s.terminals, 'endFully').mockResolvedValueOnce(false);
    await expect(s.services.closeAgentTab(s.id, 's1')).rejects.toThrow(CLOSE);
    expect(end).toHaveBeenCalledWith(tab.id, 30_000);
    expect(s.tabs()).toEqual([tab]);
    await s.services.closeAgentTab(s.id, 's1');
    expect(s.tabs()).toEqual([]);
  });

  it('also waits for the process of a tab that the person closed just before', async () => {
    const s = await setup();
    s.transcript('s1', []);
    const tab = await s.services.openClaude(s.id, 's1');
    await s.h['terminals:kill'](tab.id);
    expect(s.tabs()).toEqual([]);
    const end = vi.spyOn(s.terminals, 'endFully').mockResolvedValueOnce(false);
    await expect(s.services.closeAgentTab(s.id, 's1')).rejects.toThrow(CLOSE);
    expect(end).toHaveBeenCalledWith(tab.id, 30_000);
  });

  it('does not let a restart that was under way start the agent again', async () => {
    const s = await setup();
    s.transcript('s1', []);
    const tab = await s.services.openClaude(s.id, 's1');
    const restarted = s.h['terminals:restart'](tab.id).catch((e: Error) => e);
    await s.services.closeAgentTab(s.id, 's1');
    expect(await restarted).toBeInstanceOf(Error);
    expect(s.terminals.has(tab.id)).toBe(false);
  });
});

describe('wroteSince', () => {
  it('is false for a tab that was only opened, and true for a turn after the moment', async () => {
    const s = await setup();
    const at = Date.now();
    s.transcript('s1', [['assistant', at - 1]]);
    const tab = await s.services.openClaude(s.id, 's1');
    const wrote = () => s.services.wroteSince(s.id, 's1', at);
    expect(await wrote()).toBe(false);
    // An agent says that it is ready as it opens, before anybody wrote.
    s.activity.status(tab.id, 'idle');
    expect(await wrote()).toBe(false);
    s.transcript('s1', [
      ['assistant', at - 1],
      ['user', at + 5],
    ]);
    expect(await wrote()).toBe(true);
  });

  it.each(['working', 'done'] as const)(
    'counts work after /clear: the agent said %s, also when the tab is gone since',
    async (state) => {
      const s = await setup();
      const at = Date.now();
      s.transcript('s1', []);
      const tab = await s.services.openClaude(s.id, 's1');
      s.activity.status(tab.id, state);
      s.activity.status(tab.id, 'idle');
      expect(await s.services.wroteSince(s.id, 's1', at)).toBe(true);
      s.activity.exit(tab.id);
      await s.h['terminals:kill'](tab.id);
      expect(await s.services.wroteSince(s.id, 's1', at)).toBe(true);
      expect(await s.services.wroteSince(s.id, 's1', Date.now() + 1)).toBe(
        false,
      );
    },
  );

  it('is false while Claude Code only asks whether the folder is trusted, as it opens', async () => {
    const s = await setup();
    const at = Date.now();
    s.transcript('s1', [['assistant', at - 1]]);
    const tab = await s.services.openClaude(s.id, 's1');
    s.activity.status(tab.id, 'blocked');
    expect(await s.services.wroteSince(s.id, 's1', at)).toBe(false);
  });

  it('cannot tell when Shellie was not there all the time, unless a turn says so', async () => {
    const s = await setup();
    const before = Date.now() - 3_600_000;
    s.transcript('s1', []);
    expect(await s.services.wroteSince(s.id, 's1', before)).toBeNull();
    s.transcript('s1', [['user', before + 1]]);
    expect(await s.services.wroteSince(s.id, 's1', before)).toBe(true);
  });

  it('cannot tell without the transcript', async () => {
    const s = await setup();
    const at = Date.now();
    expect(await s.services.wroteSince(s.id, 'gone', at)).toBeNull();
    s.files.set('s1', path.join(s.dir, 'not there.jsonl'));
    expect(await s.services.wroteSince(s.id, 's1', at)).toBeNull();
  });

  it.each([
    ['cannot be read', 0],
    ['is read half', 1],
  ])('cannot tell when the transcript %s', async (_, lines) => {
    const s = await setup();
    const at = Date.now();
    s.transcript('s1', [['assistant', at - 1]]);
    const line = `${JSON.stringify({
      type: 'assistant',
      timestamp: new Date(at - 1).toISOString(),
      message: { content: [{ type: 'text', text: 'x' }] },
    })}\n`;
    const wrote = () => s.services.wroteSince(s.id, 's1', at);
    expect(await wrote()).toBe(false);
    vi.mocked(createReadStream).mockImplementationOnce(
      brokenRead(Array.from({ length: lines }, () => line)),
    );
    expect(await wrote()).toBeNull();
  });

  it('cannot tell when OpenCode’s conversation is gone by the time it is read', async () => {
    const s = await setup();
    const at = Date.now();
    s.opencode.has.add('ses_1');
    s.opencode.gone = true;
    expect(await s.services.wroteSince(s.id, 'ses_1', at)).toBeNull();
  });

  it('is the same with OpenCode', async () => {
    const s = await setup();
    const at = Date.now();
    s.opencode.has.add('ses_1');
    const wrote = () => s.services.wroteSince(s.id, 'ses_1', at);
    await s.services.openOpencode(s.id, 'ses_1', 'lab/m1');
    s.opencode.turns = [{ who: 'Agent', text: 'x', at: at - 1 }];
    expect(await wrote()).toBe(false);
    s.opencode.turns = [{ who: 'Developer', text: 'x', at: at + 1 }];
    expect(await wrote()).toBe(true);
    s.opencode.fails = true;
    expect(await wrote()).toBeNull();
  });
});

it('activeAt is the latest of what the person did in the task and what an agent printed there', async () => {
  const s = await setup();
  const { time } = s;
  expect(s.services.activeAt(s.id)).toBeNull();
  s.transcript('s1', []);
  const tab = await s.services.openClaude(s.id, 's1');
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start + 9000);
  s.activity.output(tab.id);
  clock.mockReturnValue(start + 60_000);
  expect(s.services.activeAt(s.id)).toBe(start + 9000);
  await time.addActive(s.id, [start + 1000, start + 5000]);
  expect(s.services.activeAt(s.id)).toBe(start + 9000);
  await time.addActive(s.id, [start + 20_000, start + 30_000]);
  expect(s.services.activeAt(s.id)).toBe(start + 30_000);
  clock.mockRestore();
});
