import { STAND_IN_ONLY } from './opencodeHome';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { LateStep, Step } from './opencodeModel';

/**
 * A model for a real Claude Code, on this computer, that answers with one step of a script a request, in the words of
 * the Messages API.
 */
export function fakeClaudeModel() {
  let steps: (Step | LateStep)[] = [];
  const seen: {
    tools: { name: string }[];
    system: string;
    text: string;
  }[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (!req.url?.startsWith('/v1/messages') || req.url.includes('count')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end('{}');
        return;
      }
      const asked = JSON.parse(body) as {
        model: string;
        messages: unknown[];
        system?: unknown;
        tools?: { name: string }[];
      };
      seen.push({
        tools: asked.tools ?? [],
        system: JSON.stringify(asked.system ?? ''),
        text: JSON.stringify(asked.messages),
      });
      const next = steps.shift() ?? { text: 'the end' };
      const s = typeof next === 'function' ? next() : next;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const say = (type: string, over: object) =>
        res.write(
          `event: ${type}\ndata: ${JSON.stringify({ type, ...over })}\n\n`,
        );
      say('message_start', {
        message: {
          id: `msg_${seen.length}`,
          type: 'message',
          role: 'assistant',
          model: asked.model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1000, output_tokens: 1 },
        },
      });
      const blocks = [
        ...(s.text ? [{ type: 'text', text: s.text }] : []),
        ...(s.tools ?? []).map((t, i) => ({
          type: 'tool_use',
          id: `toolu_${seen.length}_${i}`,
          name: t.name,
          input: t.args,
        })),
      ];
      blocks.forEach((b, index) => {
        const isText = 'text' in b;
        say('content_block_start', {
          index,
          content_block: isText ? { ...b, text: '' } : { ...b, input: {} },
        });
        say('content_block_delta', {
          index,
          delta: isText
            ? { type: 'text_delta', text: b.text }
            : {
                type: 'input_json_delta',
                partial_json: JSON.stringify((b as { input: unknown }).input),
              },
        });
        say('content_block_stop', { index });
      });
      say('message_delta', {
        delta: {
          stop_reason: s.tools ? 'tool_use' : 'end_turn',
          stop_sequence: null,
        },
        usage: { output_tokens: 50 },
      });
      say('message_stop', {});
      res.end();
    });
  });
  return {
    server,
    seen,
    play: (s: (Step | LateStep)[]) => {
      steps = s;
      seen.length = 0;
    },
  };
}

/**
 * What a Claude Code that a test really starts gets beside its environment: a folder of its own under `root` for
 * settings, sign-in and sessions, and the stand-in on `port` for the model. So nothing of the person's is read or used.
 */
export function ownClaudeHome(
  root: string,
  port: number,
): Record<string, string> {
  const dir = path.join(root, 'claude-home');
  fs.mkdirSync(dir, { recursive: true });
  return {
    ...STAND_IN_ONLY,
    CLAUDE_CONFIG_DIR: dir,
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
    ANTHROPIC_API_KEY: 'made-up',
    ANTHROPIC_AUTH_TOKEN: '',
    CLAUDE_CODE_OAUTH_TOKEN: '',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
  };
}
