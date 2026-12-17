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
const ERRORISH =
  /\b(uncaught|unhandled|exception|error|ENOENT|EACCES|failed)\b/i;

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
    if (argv[i] === '--seconds') out.seconds = Number(argv[++i]);
    else if (argv[i] === '--eval') out.evals.push(argv[++i]);
    else if (argv[i] === '--root') out.root = argv[++i];
  }
  return out;
}

/**
 * @param {string} line
 * @returns {boolean} true for a line that is a real error, false for known harmless noise
 */
export function isRealError(line) {
  if (NOISE.some((re) => re.test(line))) return false;
  return ERRORISH.test(line);
}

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
 * @param {() => boolean} exited
 * @returns {Promise<string | null>} the page target's websocket url, or null on timeout
 */
async function waitForPage(port, exited) {
  const end = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < end && !exited()) {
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
          !t.url?.startsWith('devtools://'),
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
 * @returns {Promise<{ started: boolean, errors: string[], evals: { expr: string, value?: unknown, error?: string }[], note?: string }>}
 */
export async function verifyApp({ seconds, evals, root }) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-verify-'));
  /** @type {string[]} */
  const errors = [];
  /** @type {{ expr: string, value?: unknown, error?: string }[]} */
  const results = [];
  let child;
  let exited = false;
  let collecting = true; // our own shutdown makes Electron log errors; not the app's
  let ws;
  try {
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
    child.on('exit', () => (exited = true));
    child.on('error', (e) => {
      exited = true;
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
    const url = await waitForPage(port, () => exited);
    if (!url) {
      const note = exited
        ? `the app exited before a window opened: ${tail.slice(-300)}`
        : `no window within ${START_TIMEOUT_MS / 1000} s`;
      return { started: false, errors, evals: results, note };
    }

    ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error('cdp connect timed out')), 20_000);
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('cdp connect failed'));
    });
    let nextId = 1;
    /** @type {Map<number, (m: any) => void>} */
    const pending = new Map();
    ws.onmessage = (/** @type {MessageEvent} */ ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && pending.has(m.id)) {
        pending.get(m.id)?.(m);
        pending.delete(m.id);
      } else if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        const text = d.exception?.description ?? d.text ?? 'exception';
        if (!NOISE.some((re) => re.test(text)))
          errors.push(clip(`Uncaught ${text}`));
      } else if (
        m.method === 'Log.entryAdded' &&
        m.params.entry.level === 'error'
      ) {
        const text = m.params.entry.text ?? '';
        if (isRealError(text)) errors.push(clip(text));
      }
    };
    const send = (/** @type {string} */ method, params = {}) =>
      new Promise((resolve) => {
        const id = nextId++;
        pending.set(id, resolve);
        setTimeout(
          () => resolve({ error: { message: `${method} timed out` } }),
          20_000,
        );
        ws.send(JSON.stringify({ id, method, params }));
      });
    await send('Runtime.enable');
    await send('Log.enable');
    await sleep(seconds * 1000);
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
    return { started: true, errors, evals: results };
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
    fs.rmSync(userData, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await verifyApp(parseArgs(process.argv.slice(2))).catch(
    (e) => ({
      started: false,
      errors: [],
      evals: [],
      note: String(e?.message ?? e),
    }),
  );
  console.log(JSON.stringify(result));
  process.exit(0);
}
