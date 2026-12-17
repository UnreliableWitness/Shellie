// Starts the Shellie dev app, collects its errors and runs expressions in its window, for the verifier agent.
// Prints one JSON line and always exits 0: the caller reads the line, not the exit code.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const START_TIMEOUT_MS = 180_000;
const NOISE = [/Electron Security Warning/i, /Autofill\.(enable|setAddresses)/];
// an uncaught exception, an unhandled rejection, a thrown Error from the app or Electron's report of an IPC handler
// that threw (`Error occurred in handler for 'x': Error: boom`); Chromium's own `[pid:time:ERROR:file.cc(1)] ...`
// log lines and words like "failed" alone do not count
const REAL_ERROR =
  /Uncaught|UnhandledPromiseRejection|Unhandled rejection|^\s*(\w+)?Error: |^\s*Error occurred in handler for /;

/**
 * @param {string[]} argv
 * @returns {{ seconds: number, evals: string[], root: string }}
 */
export function parseArgs(argv) {
  const out = {
    seconds: 20,
    evals: /** @type {string[]} */ ([]),
    root: process.cwd(),
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag !== '--seconds' && flag !== '--eval' && flag !== '--root')
      continue;
    const value = argv[i + 1];
    if (value === undefined) continue; // a flag without a value is ignored
    i++;
    if (flag === '--seconds') {
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) out.seconds = n;
    } else if (flag === '--eval') out.evals.push(value);
    else out.root = value;
  }
  return out;
}

/**
 * @param {string} line
 * @returns {boolean} true for a line that is a real error, false for known harmless noise
 */
export function isRealError(line) {
  if (isNoise(line)) return false;
  return REAL_ERROR.test(line);
}

/** @param {string} line */
const isNoise = (line) => NOISE.some((re) => re.test(line));

/** @returns {Promise<number>} a free TCP port, found by binding port 0 */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = /** @type {net.AddressInfo} */ (srv.address());
      srv.close(() => resolve(port));
    });
  });
}

const sleep = (/** @type {number} */ ms) =>
  new Promise((r) => setTimeout(r, ms));

/**
 * @param {number} port
 * @param {() => boolean} gone true once nothing of the app is left running
 * @param {number} timeoutMs
 * @returns {Promise<string | null>} the page target's websocket url, or null on timeout or when the app is gone
 */
async function waitForPage(port, gone, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end && !gone()) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`, {
        signal: AbortSignal.timeout(3000),
      });
      const targets = await res.json();
      const page = targets.find(
        (
          /** @type {{ type: string, url?: string, webSocketDebuggerUrl?: string }} */ t,
        ) =>
          t.type === 'page' &&
          t.webSocketDebuggerUrl &&
          !t.url?.startsWith('devtools://') &&
          !t.url?.includes('splash.html'), // the splash window closes by itself
      );
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // not listening yet
    }
    await sleep(1000);
  }
  return null;
}

/**
 * @param {string} line
 * @returns {string}
 */
const clip = (line) => line.slice(0, 500);

/**
 * @param {{ seconds: number, evals: string[], root: string }} args
 * @param {{ startTimeoutMs?: number }} [opts]
 * @returns {Promise<{ started: boolean, errors: string[], evals: { expr: string, value?: unknown, error?: string }[], note?: string }>}
 */
export async function verifyApp(
  { seconds, evals, root },
  { startTimeoutMs = START_TIMEOUT_MS } = {},
) {
  /** @type {string | undefined} */
  let userData;
  /** @type {string[]} */
  const notes = [];
  /** @type {string[]} */
  const errors = [];
  /** @type {{ expr: string, value?: unknown, error?: string }[]} */
  const results = [];
  let child;
  let spawnFailed = false;
  let collecting = true; // our own shutdown makes Electron log errors; not the app's
  let ws;
  try {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-verify-'));
    const port = await freePort();
    child = spawn(
      'npm',
      [
        'start',
        '--',
        '--',
        `--remote-debugging-port=${port}`,
        '--use-mock-keychain',
      ],
      {
        cwd: root,
        detached: true,
        env: {
          ...process.env,
          SHELLIE_USER_DATA: userData,
          SHELLIE_TELEMETRY: '0',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let tail = '';
    child.on('error', (e) => {
      spawnFailed = true;
      tail += e.message;
    });
    for (const stream of [child.stdout, child.stderr]) {
      let buf = '';
      stream.on('data', (/** @type {Buffer} */ d) => {
        tail = (tail + d).slice(-1000);
        buf += d;
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        if (collecting && stream === child.stderr)
          for (const l of lines)
            if (isRealError(l)) errors.push(clip(l.trim()));
      });
    }
    // npm may exit while Electron, its grandchild, is still starting: only give up when the whole group is gone
    const gone = () => {
      if (spawnFailed) return true;
      try {
        process.kill(-(child?.pid ?? 0), 0);
        return false;
      } catch {
        return true;
      }
    };
    const url = await waitForPage(port, gone, startTimeoutMs);
    if (!url) {
      const note = gone()
        ? `the app exited before a window opened: ${tail.slice(-300)}`
        : `no window within ${startTimeoutMs / 1000} s`;
      return { started: false, errors, evals: results, note };
    }

    ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('cdp connect timed out')),
        20_000,
      );
      ws.onopen = () => {
        clearTimeout(timer);
        resolve(undefined);
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('cdp connect failed'));
      };
    });
    let nextId = 1;
    /** @type {Map<number, (m: any) => void>} */
    const pending = new Map();
    let closed = false;
    /** @type {() => void} */
    let onClosed = () => {};
    const closedSignal = new Promise((r) => (onClosed = () => r(undefined)));
    ws.onclose = () => {
      if (closed) return;
      closed = true;
      for (const resolve of pending.values())
        resolve({ error: { message: 'the page closed' } });
      pending.clear();
      onClosed();
    };
    ws.onmessage = (/** @type {MessageEvent} */ ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)?.(m);
        pending.delete(m.id);
      } else if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        const text = d.exception?.description ?? d.text ?? 'exception';
        if (!isNoise(text)) errors.push(clip(`Uncaught ${text}`));
      } else if (
        m.method === 'Log.entryAdded' &&
        m.params.entry.level === 'error'
      ) {
        const text = m.params.entry.text ?? '';
        if (!isNoise(text)) errors.push(clip(text));
      }
    };
    const send = (/** @type {string} */ method, params = {}) =>
      new Promise((resolve) => {
        if (closed) return resolve({ error: { message: 'the page closed' } });
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          resolve({ error: { message: `${method} timed out` } });
        }, 20_000);
        pending.set(id, (m) => {
          clearTimeout(timer);
          resolve(m);
        });
        ws.send(JSON.stringify({ id, method, params }));
      });
    const enabled = /** @type {any[]} */ ([
      await send('Runtime.enable'),
      await send('Log.enable'),
    ]);
    if (enabled.some((r) => r.error))
      notes.push('errors could not be collected from the page');
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let waitTimer;
    await Promise.race([
      new Promise((r) => (waitTimer = setTimeout(r, seconds * 1000))),
      closedSignal,
    ]);
    clearTimeout(waitTimer);
    if (closed) {
      errors.push("The app's page closed during the check");
      notes.push('the page went away before the check was over');
    }
    for (const expr of evals) {
      const r = /** @type {any} */ (
        await send('Runtime.evaluate', {
          expression: expr,
          awaitPromise: true,
          returnByValue: true,
        })
      );
      if (r.error) results.push({ expr, error: r.error.message });
      else if (r.result.exceptionDetails)
        results.push({
          expr,
          error:
            r.result.exceptionDetails.exception?.description ??
            r.result.exceptionDetails.text,
        });
      else results.push({ expr, value: r.result.result.value });
    }
    return {
      started: true,
      errors,
      evals: results,
      ...(notes.length ? { note: notes.join('; ') } : {}),
    };
  } catch (e) {
    return {
      started: false,
      errors,
      evals: results,
      note: String(e?.message ?? e),
    };
  } finally {
    collecting = false;
    try {
      ws?.close();
    } catch {
      // already closed
    }
    if (child?.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // group already gone
      }
    }
    await sleep(1500);
    if (child?.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // group already gone
      }
    }
    if (userData) fs.rmSync(userData, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await Promise.resolve()
    .then(() => verifyApp(parseArgs(process.argv.slice(2))))
    .catch((e) => ({
      started: false,
      errors: [],
      evals: [],
      note: String(e?.message ?? e),
    }));
  console.log(JSON.stringify(result));
  process.exit(0);
}
