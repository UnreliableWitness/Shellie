import { describe, expect, it } from 'vitest';
import { commandsGate, fieldsWaiting, type Commands } from './commandsGate';

const c = (o: Partial<Commands> = {}): Commands => ({
  setup: null,
  run: null,
  apm: null,
  ...o,
});

describe('commandsGate', () => {
  it('file: the page has no settings', () => {
    expect(
      commandsGate({
        page: null,
        accepted: null,
        fileNow: null,
        overrides: {},
      }),
    ).toEqual({
      state: 'file',
    });
  });

  it('never: nothing accepted and the file differs', () => {
    const page = c({ setup: ['npm ci'] });
    expect(
      commandsGate({ page, accepted: null, fileNow: null, overrides: {} }),
    ).toEqual({
      state: 'never',
      next: page,
    });
  });

  it('auto-accepts from never when the file now equals the page', () => {
    const page = c({ setup: ['npm ci'], run: { dev: 'npm start' } });
    const g = commandsGate({
      page,
      accepted: null,
      fileNow: structuredClone(page),
      overrides: {},
    });
    expect(g).toEqual({ state: 'accepted', use: page, autoAccept: page });
  });

  it('accepted: equal to the accepted ones, no autoAccept', () => {
    const page = c({ setup: ['a', 'b'] });
    const g = commandsGate({
      page,
      accepted: structuredClone(page),
      fileNow: page,
      overrides: {},
    });
    expect(g).toEqual({ state: 'accepted', use: page });
    expect(g.autoAccept).toBeUndefined();
  });

  it('a later change after auto-accept is waiting', () => {
    const old = c({ setup: ['a'] });
    const page = c({ setup: ['a', 'b'] });
    expect(
      commandsGate({ page, accepted: old, fileNow: old, overrides: {} }),
    ).toEqual({
      state: 'waiting',
      use: old,
      next: page,
    });
  });

  it('no auto-accept when accepted exists even if file equals page', () => {
    const old = c({ setup: ['a'] });
    const page = c({ setup: ['b'] });
    const g = commandsGate({
      page,
      accepted: old,
      fileNow: page,
      overrides: {},
    });
    expect(g.state).toBe('waiting');
    expect(g.autoAccept).toBeUndefined();
  });

  it('an override hides the field from the comparison', () => {
    const old = c({ setup: ['a'], run: { dev: 'x' } });
    const page = c({ setup: ['b'], run: { dev: 'x' } });
    expect(
      commandsGate({
        page,
        accepted: old,
        fileNow: null,
        overrides: { setup: ['mine'] },
      }).state,
    ).toBe('accepted');
    const p2 = c({ setup: ['a'], run: { dev: 'y' } });
    expect(
      commandsGate({
        page: p2,
        accepted: old,
        fileNow: null,
        overrides: { run: {} },
      }).state,
    ).toBe('accepted');
    expect(
      commandsGate({
        page: p2,
        accepted: old,
        fileNow: null,
        overrides: { setup: [] },
      }).state,
    ).toBe('waiting');
  });

  it('page removes setup after an accepted setup: waiting with next.setup null', () => {
    const old = c({ setup: ['npm ci'] });
    const page = c();
    expect(
      commandsGate({ page, accepted: old, fileNow: null, overrides: {} }),
    ).toEqual({
      state: 'waiting',
      use: old,
      next: page,
    });
  });

  it('empty run map differs from absent', () => {
    const old = c({ run: null });
    const page = c({ run: {} });
    expect(
      commandsGate({ page, accepted: old, fileNow: null, overrides: {} }).state,
    ).toBe('waiting');
  });

  it('compares shell characters, whitespace and multi-line text exactly', () => {
    const base = c({ setup: ['echo "a" && ls | wc -l'], run: { dev: 'a\nb' } });
    const same = structuredClone(base);
    expect(
      commandsGate({ page: same, accepted: base, fileNow: null, overrides: {} })
        .state,
    ).toBe('accepted');
    for (const page of [
      c({ setup: ['echo "a" && ls | wc -l '], run: { dev: 'a\nb' } }),
      c({ setup: ['echo "a" & ls | wc -l'], run: { dev: 'a\nb' } }),
      c({ setup: ['echo "a" && ls | wc -l'], run: { dev: 'a\r\nb' } }),
      c({ setup: ['echo "a" && ls | wc -l'], run: { dev: 'a\nb', x: 'y' } }),
    ]) {
      expect(
        commandsGate({ page, accepted: base, fileNow: null, overrides: {} })
          .state,
      ).toBe('waiting');
    }
  });

  it('apm: false, list and null are all different', () => {
    const a = (apm: Commands['apm']) => c({ apm });
    expect(
      commandsGate({
        page: a(false),
        accepted: a(null),
        fileNow: null,
        overrides: {},
      }).state,
    ).toBe('waiting');
    expect(
      commandsGate({
        page: a(['x']),
        accepted: a(['x']),
        fileNow: null,
        overrides: {},
      }).state,
    ).toBe('accepted');
    expect(
      commandsGate({
        page: a(['x', 'y']),
        accepted: a(['y', 'x']),
        fileNow: null,
        overrides: {},
      }).state,
    ).toBe('waiting');
  });

  it('nothing to gate: only non-command settings, or all commands overridden', () => {
    expect(
      commandsGate({ page: c(), accepted: null, fileNow: null, overrides: {} }),
    ).toEqual({
      state: 'accepted',
      use: c(),
    });
    const page = c({ setup: ['a'], run: { d: 'x' }, apm: ['p'] });
    const g = commandsGate({
      page,
      accepted: null,
      fileNow: null,
      overrides: { setup: [], run: {}, apm: [] },
    });
    expect(g).toEqual({ state: 'accepted', use: page });
    expect(g.autoAccept).toBeUndefined();
  });

  it('an apm override skips the apm comparison', () => {
    const old = c({ apm: ['a'] });
    const page = c({ apm: ['b'] });
    expect(
      commandsGate({
        page,
        accepted: old,
        fileNow: null,
        overrides: { apm: [] },
      }).state,
    ).toBe('accepted');
  });

  it('auto-accept stores the file value for an overridden field, so removing the override waits', () => {
    const page = c({ setup: ['page setup'], run: { d: 'x' } });
    const file = c({ setup: ['file setup'], run: { d: 'x' } });
    const g = commandsGate({
      page,
      accepted: null,
      fileNow: file,
      overrides: { setup: ['mine'] },
    });
    expect(g.autoAccept).toEqual(file);
    expect(g).toMatchObject({ state: 'accepted', use: file });
    const later = commandsGate({
      page,
      accepted: g.autoAccept!,
      fileNow: file,
      overrides: {},
    });
    expect(later.state).toBe('waiting');
    const noFile = commandsGate({
      page,
      accepted: null,
      fileNow: c({ run: { d: 'x' } }),
      overrides: { setup: ['mine'] },
    });
    expect(noFile.autoAccept).toEqual(c({ run: { d: 'x' } }));
  });

  it('a field nobody accepted waits, now or once the page sets it', () => {
    const accepted = { setup: ['a'] };
    const at = (page: Commands) =>
      commandsGate({ page, accepted, fileNow: null, overrides: {} });
    expect(at(c({ setup: ['a'], run: { dev: 'x' } }))).toEqual({
      state: 'waiting',
      use: c({ setup: ['a'] }),
      next: c({ setup: ['a'], run: { dev: 'x' } }),
    });
    // The page sets no runs: nothing of it to accept. Set later, it waits.
    expect(at(c({ setup: ['a'] })).state).toBe('accepted');
    expect(at(c({ setup: ['a'], run: {} })).state).toBe('waiting');
  });

  it('names the fields that wait, without the overridden ones', () => {
    const page = c({ setup: ['b'], run: { dev: 'x' }, apm: false });
    const waiting = commandsGate({
      page,
      accepted: c({ setup: ['a'], run: { dev: 'x' } }),
      fileNow: null,
      overrides: { apm: 'auto' },
    });
    expect(fieldsWaiting(waiting, { apm: 'auto' })).toEqual(['setup']);
    const never = commandsGate({
      page: c({ run: {} }),
      accepted: null,
      fileNow: null,
      overrides: {},
    });
    expect(fieldsWaiting(never, {})).toEqual(['run']);
    expect(fieldsWaiting({ state: 'file' }, {})).toEqual([]);
  });
});
