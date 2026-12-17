import { describe, expect, it } from 'vitest';
import { isRealError, parseArgs } from './verify-app.mjs';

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

describe('isRealError', () => {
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
