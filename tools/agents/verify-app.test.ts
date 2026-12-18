import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRealError, parseArgs, verifyApp } from './verify-app.mjs';

describe('parseArgs', () => {
  it('has defaults', () => {
    expect(parseArgs([])).toEqual({
      seconds: 20,
      evals: [],
      root: process.cwd(),
    });
  });

  it('collects every --eval', () => {
    const a = parseArgs(['--eval', 'document.title', '--eval', '1+1']);
    expect(a.evals).toEqual(['document.title', '1+1']);
  });

  it('reads --seconds and --root', () => {
    const a = parseArgs(['--seconds', '5', '--root', '/x']);
    expect(a.seconds).toBe(5);
    expect(a.root).toBe('/x');
  });
});

describe('parseArgs with bad input', () => {
  it('falls back to 20 seconds for a value that is not a positive number', () => {
    expect(parseArgs(['--seconds', 'abc']).seconds).toBe(20);
    expect(parseArgs(['--seconds', '0']).seconds).toBe(20);
    expect(parseArgs(['--seconds', '-3']).seconds).toBe(20);
  });

  it('ignores a trailing --eval or --root without a value', () => {
    expect(parseArgs(['--eval']).evals).toEqual([]);
    expect(parseArgs(['--root']).root).toBe(process.cwd());
  });
});

describe('isRealError', () => {
  it('is true for the app throwing', () => {
    expect(isRealError('Error: ENOENT: no such file')).toBe(true);
    expect(isRealError('UnhandledPromiseRejectionWarning: boom')).toBe(true);
  });

  it('is false for Chromium log lines and plain words', () => {
    expect(
      isRealError(
        '[12345:1217/101112.123:ERROR:gpu_process_host.cc(991)] GPU process exited unexpectedly',
      ),
    ).toBe(false);
    expect(isRealError('failed to load optional font')).toBe(false);
    expect(isRealError('an error happened somewhere')).toBe(false);
  });

  it("is true for an error thrown in Electron's IPC handler, false for a bracketed Chromium line", () => {
    expect(isRealError("Error occurred in handler for 'x': Error: boom")).toBe(
      true,
    );
    expect(
      isRealError(
        "[123:1217/101112.123:ERROR:ipc_handler.cc(1)] Error occurred in handler for 'x': Error: boom",
      ),
    ).toBe(false);
    expect(
      isRealError('[123:1217/101112.123:ERROR:file.cc(1)] Error: something'),
    ).toBe(false);
  });

  it('is true for an uncaught exception', () => {
    expect(isRealError('Uncaught TypeError: x')).toBe(true);
  });

  it('is false for an Electron security warning', () => {
    expect(
      isRealError(
        'Electron Security Warning (Insecure Content-Security-Policy) This renderer process has either no Content Security Policy set',
      ),
    ).toBe(false);
  });

  it('is false for a DevTools Autofill.enable line', () => {
    expect(
      isRealError(
        '[1:ERROR:CONSOLE(1)] "Request Autofill.enable failed. {"code":-32601,"message":"\'Autofill.enable\' wasn\'t found"}", source: devtools://devtools/bundled/core/protocol_client/protocol_client.js',
      ),
    ).toBe(false);
  });
});

describe('verifyApp', () => {
  it('reports started false with a note when there is no app to start', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-empty-'));
    try {
      const r = await verifyApp(
        { seconds: 1, evals: [], root },
        { startTimeoutMs: 10_000 },
      );
      expect(r.started).toBe(false);
      expect(r.note).toBeTruthy();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
});
