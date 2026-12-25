import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { startLookServer } from './lookServer';

/**
 * Whether the real agents can use the tool. Made-up answers; it reads nothing. Never part of the suite:
 *
 *   SHELLIE_REAL_SERVER=1 npx vitest run src/main/bots/look/realServer.test.ts
 */
const run = (command: string, args: string[], cwd: string, env = {}) =>
  new Promise<string>((resolve) => {
    const p = spawn(command, args, {
      cwd,
      env: { ...process.env, ANTHROPIC_API_KEY: undefined, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => p.kill('SIGKILL'), 80_000);
    p.on('close', () => {
      clearTimeout(timer);
      resolve(out);
    });
  });
const PROMPT =
  'Read the errors of the log shop of the last 48 hours, and say in one line which method fails.';

describe.skipIf(!process.env.SHELLIE_REAL_SERVER)('the real agents', () => {
  it.concurrent.each(['claude', 'opencode'])(
    '%s reads through it',
    async (agent) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-look-'));
      const asks: unknown[] = [];
      const server = await startLookServer({
        logs: ['shop'],
        read: async (ask) => {
          asks.push(ask);
          return 'errors:\n- type: NullReference · times: 31\n  - at Shop.OrderTotal.Sum (a.cs:4)';
        },
      });
      const { url, headers } = server;
      try {
        const file = path.join(dir, 'mcp.json');
        fs.writeFileSync(
          file,
          JSON.stringify({
            mcpServers: { shellie: { type: 'http', url, headers } },
          }),
        );
        const out =
          agent === 'claude'
            ? await run(
                'claude',
                [
                  '-p',
                  PROMPT,
                  '--model',
                  'haiku',
                  '--permission-mode',
                  'dontAsk',
                  '--tools',
                  'Read',
                  '--allowedTools',
                  'mcp__shellie__read_log',
                  '--strict-mcp-config',
                  '--mcp-config',
                  file,
                  '--setting-sources',
                  'local',
                ],
                dir,
              )
            : await run(
                'opencode',
                ['run', '-m', 'opencode/big-pickle', PROMPT],
                dir,
                {
                  OPENCODE_CONFIG_CONTENT: JSON.stringify({
                    mcp: {
                      shellie: { type: 'remote', url, headers, oauth: false },
                    },
                    permission: { '*': 'deny', 'shellie_*': 'allow' },
                  }),
                },
              );
        console.log(agent, out.slice(-500), JSON.stringify(asks));
        expect(asks).toContainEqual({
          log: 'shop',
          question: 'errors',
          hours: 48,
        });
        expect(out).toContain('OrderTotal.Sum');
      } finally {
        await server.close();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    90_000,
  );
});
