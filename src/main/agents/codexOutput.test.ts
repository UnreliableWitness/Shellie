import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OUT_OF_USAGE } from '../brain/jobReason';
import { codexListener } from './codexOutput';

/** What Codex 0.180.0 printed, with a stand-in for the model (2026-12-31). */
const recorded = (name: string) =>
  readFileSync(
    path.join(__dirname, '__fixtures__', 'codex', `${name}.jsonl`),
    'utf8',
  )
    .trim()
    .split('\n');
const heard = (lines: string[]) => {
  const l = codexListener();
  for (const line of lines) l.take(line);
  return l;
};
const failing = (message: string) =>
  heard([JSON.stringify({ type: 'turn.failed', error: { message } })]);

describe('codexListener', () => {
  it('hears the session and the last answer of a good run', () => {
    const l = heard(['a login banner', '{not json', ...recorded('good')]);
    expect(l.session).toMatch(/^[0-9a-f-]{36}$/);
    expect(l.text).toBe('DONE');
    expect([l.failed, l.limit, l.broke]).toEqual([null, false, null]);
  });

  it('takes the last of several answers', () => {
    const said = (text: string) =>
      JSON.stringify({
        type: 'item.completed',
        item: { type: 'agent_message', text },
      });
    expect(heard([said('first'), said('second')]).text).toBe('second');
  });

  it('says that Codex is not signed in', () => {
    const why = 'Codex is not signed in on this computer';
    expect(heard(recorded('signed-out'))).toMatchObject({
      failed: why,
      limit: false,
    });
    // As they stand in the program.
    for (const said of [
      'Not logged in',
      'Your access token could not be refreshed. Please log out and sign in again.',
    ])
      expect(failing(said).failed).toBe(why);
  });

  it('says that the plan is used up, in words that are known as a limit', () => {
    const l = heard(recorded('limit'));
    expect(l.limit).toBe(true);
    expect(l.failed).toMatch(/^Codex stopped: .*usage limit/);
    expect(l.failed).toMatch(OUT_OF_USAGE);
  });

  it('gives any other reason as Codex said it, cut short', () => {
    expect(failing('The model is not supported.')).toMatchObject({
      failed: 'Codex stopped: The model is not supported.',
      limit: false,
    });
    expect(failing('x'.repeat(5000)).failed!.length).toBeLessThan(400);
  });

  it('did not end well when it never said so', () => {
    expect(heard(recorded('good').slice(0, -1)).failed).toBe('Codex stopped');
    expect(heard([]).failed).toBe('Codex stopped');
  });

  it('forgets a connection that came back', () => {
    const lost = JSON.stringify({
      type: 'error',
      message: 'Reconnecting... 1/5 (rate limit)',
    });
    const [first, ...rest] = recorded('good');
    expect(heard([first!, lost]).limit).toBe(true);
    expect(heard([first!, lost, ...rest])).toMatchObject({
      failed: null,
      limit: false,
    });
  });

  it('goes on after an item that is only a warning', () => {
    expect(heard(recorded('warning'))).toMatchObject({
      text: 'DONE',
      failed: null,
      broke: null,
    });
  });

  it('says that Codex used a tool of its own, as soon as it starts', () => {
    for (const name of ['command', 'file-change', 'web-search', 'helper']) {
      const lines = recorded(name);
      const at = lines.findIndex((l) =>
        /item\.started.*"(command_execution|file_change|web_search|collab_tool_call)"/.test(
          l,
        ),
      );
      expect(at, name).toBeGreaterThan(0);
      expect(heard(lines.slice(0, at)).broke, name).toBeNull();
      for (const part of [lines.slice(0, at + 1), lines])
        expect(heard(part).broke, name).toBe(
          'Codex used a tool of its own, so Shellie stopped it',
        );
    }
  });

  it('does not mind an edit that was refused: Codex prints no item for it', () => {
    expect(heard(recorded('patch-refused'))).toMatchObject({
      failed: null,
      broke: null,
    });
  });
});
