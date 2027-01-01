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
const heard = (lines: string[], hasTools = true) => {
  const l = codexListener(hasTools);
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

  it('knows no server of Shellie in a run without tools', () => {
    const line = JSON.stringify({
      type: 'item.started',
      item: { type: 'mcp_tool_call', server: 'shellie', tool: 'read_file' },
    });
    expect(heard([line]).broke).toBeNull();
    expect(heard([line], false).broke).toBe(
      'Codex used a tool that is not Shellie’s, so Shellie stopped it',
    );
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

  it('does not take another refusal for a missing sign-in', () => {
    const said = 'unexpected status 403 Forbidden: req 401 abc, not logged in';
    expect(failing(said).failed).toBe(`Codex stopped: ${said}`);
    expect(
      failing('exceeded retry limit, last status: 401 Unauthorized').failed,
    ).toContain('not signed in');
  });

  it('says that the plan is used up, in words that are known as a limit', () => {
    const l = heard(recorded('limit'));
    expect(l.limit).toBe(true);
    expect(l.failed).toMatch(/^Codex stopped: .*usage limit/);
    expect(l.failed).toMatch(OUT_OF_USAGE);
  });

  it.each([
    'You’ve hit your usage limit for GPT-6.3 Astra. Switch to another model now, or try again later.',
    "You've hit your usage limit.",
    'exceeded retry limit, last status: 429 Too Many Requests, request id: abc',
    'Your workspace is out of credits. Ask your workspace owner to refill in order to continue.',
    'You hit your spend cap set by the owner of your workspace. Ask an owner to increase your spend cap to continue.',
    'Quota exceeded. Check your plan and billing details.',
  ])('knows as a limit: %s', (said) => {
    expect(failing(said)).toMatchObject({
      limit: true,
      failed: `Codex stopped: ${said}`,
    });
  });

  it.each([
    'unexpected status 400 Bad Request: you reached the rate limit of the API',
    'Rate limit reached for tokens per minute (TPM). Please try again in 2s.',
    'unexpected status 403 Forbidden: you’ve hit your usage limit',
    'stream disconnected before completion: rate_limit_exceeded',
  ])('does not take for a limit: %s', (said) => {
    expect(failing(said)).toMatchObject({
      limit: false,
      failed: `Codex stopped: ${said}`,
    });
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
    expect(heard([first!, lost])).toMatchObject({
      isWaiting: true,
      limit: false,
    });
    expect(heard([first!, lost, ...rest])).toMatchObject({
      isWaiting: false,
      failed: null,
    });
  });

  it('knows when Codex only waits for its connection', () => {
    const gone = recorded('network-gone');
    expect(heard(gone.slice(0, 2)).isWaiting).toBe(false);
    for (let n = 3; n <= gone.length; n++)
      expect(heard(gone.slice(0, n)).isWaiting).toBe(true);
    const back = recorded('network-back');
    expect(heard(back.slice(0, 3)).isWaiting).toBe(true);
    const l = heard(back.slice(0, 4));
    expect(l.isWaiting).toBe(false);
    // It is not why a later stop happened.
    expect(l.failed).toBe('Codex stopped');
    expect(heard(back).failed).toBeNull();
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

  it('says so of a tool that another server than Shellie’s serves', () => {
    const lines = recorded('other-server');
    const at = lines.findIndex((l) => l.includes('"server":"other"'));
    expect(heard(lines.slice(0, at)).broke).toBeNull();
    expect(heard(lines.slice(0, at + 1)).broke).toBe(
      'Codex used a tool that is not Shellie’s, so Shellie stopped it',
    );
    // A server that calls itself as Codex does.
    const poke = lines[at]!.replace('"other"', '"codex"');
    expect(heard([poke]).broke).not.toBeNull();
  });

  it('lets Codex list what servers offer, which it does itself', () => {
    expect(heard(recorded('list-resources'))).toMatchObject({
      failed: null,
      broke: null,
    });
  });

  it('does not mind an edit that was refused: Codex prints no item for it', () => {
    expect(heard(recorded('patch-refused'))).toMatchObject({
      failed: null,
      broke: null,
    });
  });
});
