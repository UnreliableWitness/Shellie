import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * What the model answers to one request: a script for Codex's script tool, a call of a tool it is given directly (known
 * by `name` in what was tried), or its last words.
 */
export type Turn =
  | { script: string }
  | { name: string; tool: string; group: string; args: object }
  | { say: string };

/** How one line of a script went. */
export type Tried = { worked: boolean; said: string };

export type CodexStandIn = {
  /** Points Codex at the stand-in, for `closedCodex`'s `extraArgs`. */
  args: string[];
  /** How what it tried went, by name. Only this stand-in's own: a run that goes on sends all from before again. */
  tried: () => Map<string, Tried>;
  /** How many requests Codex made. */
  requests: () => number;
  /** The names of the tools the model is given directly, beside those of the script tool. */
  offered: () => string[];
  /**
   * Whether a text was in anything Codex sent. A request holds OpenAI's own instructions, so nothing else of it is
   * given out: a failing test must not print them.
   */
  wasSent: (text: string) => boolean;
  /** How often a text was in the last request, which holds all of the session so far. */
  timesSent: (text: string) => number;
  close: () => Promise<void>;
};

const J = JSON.stringify;
/** A text as it stands inside JSON. */
const inJson = (text: string) => J(text).slice(1, -1);

/**
 * A turn for each line, which tries it and tells how it went. Real models are given one tool that runs a script, and
 * the script calls the others. One line at a time, so that what went before is known when Shellie ends the run.
 */
export const attempts = (lines: Record<string, string>): Turn[] =>
  Object.entries(lines).map(([name, code]) => ({
    script: `
let worked = true;
let said;
try {
  said = await (async () => ${code})();
} catch (e) {
  worked = false;
  said = String(e?.message ?? e);
}
if (typeof said !== 'string') said = JSON.stringify(said) ?? 'undefined';
text(JSON.stringify([${J(name)}, worked, said]));`,
  }));

type Body = { input?: any[]; tools?: any[] };

/** The names of tools, and of those inside a group of them. */
const namesOf = (tools: any[]): string[] =>
  tools.flatMap((tool) =>
    Array.isArray(tool?.tools)
      ? namesOf(tool.tools)
      : // One that OpenAI runs itself, such as a web search, has only a type.
        [String(tool?.name ?? tool?.type)],
  );

/** Real models get their tools among the input, others beside it. */
const toolsOf = (body: Body): string[] =>
  namesOf([
    ...(body.tools ?? []),
    ...(body.input ?? []).flatMap((i) => i?.tools ?? []),
  ]);

/** What the tools gave back in one request: the texts of each call. */
const outputsOf = (body: Body): { call: string; texts: string[] }[] =>
  (body.input ?? [])
    .filter((i) => String(i?.type).endsWith('_output'))
    .map((i) => ({
      call: String(i.call_id),
      texts: (Array.isArray(i.output) ? i.output : [{ text: i.output }]).map(
        (part: any) => String(part?.text ?? ''),
      ),
    }));

/**
 * A local server that stands in for OpenAI: it speaks the Responses API and answers each request with the next of
 * `turns`, then with "DONE". No account, no cost, and nothing leaves this computer.
 */
export async function startCodexStandIn(turns: Turn[]): Promise<CodexStandIn> {
  const sent: string[] = [];
  const tried = new Map<string, Tried>();
  const offered = new Set<string>();
  const run = Math.random().toString(36).slice(2);
  /** The turn of each call that this stand-in asked for. */
  const calls = new Map<string, Turn>();

  const answer = (body: Body, res: http.ServerResponse) => {
    for (const name of toolsOf(body)) offered.add(name);
    for (const { call, texts } of outputsOf(body)) {
      const asked = calls.get(call);
      if (!asked) continue;
      // Codex does not say whether such a call worked, only what came back.
      if ('tool' in asked)
        tried.set(asked.name, { worked: true, said: texts.join('\n') });
      else
        for (const text of texts)
          try {
            const [name, worked, said] = JSON.parse(text);
            tried.set(name, { worked, said });
          } catch {
            // What Codex says of the script itself.
          }
    }
    const n = sent.length;
    const turn = turns[n - 1] ?? { say: 'DONE' };
    const call_id = `call-${run}-${n}`;
    calls.set(call_id, turn);
    const item =
      'script' in turn
        ? {
            type: 'custom_tool_call',
            id: `ct-${run}-${n}`,
            call_id,
            name: 'exec',
            namespace: 'functions',
            input: turn.script,
          }
        : 'tool' in turn
          ? {
              type: 'function_call',
              id: `fc-${run}-${n}`,
              call_id,
              name: turn.tool,
              namespace: turn.group,
              arguments: J(turn.args),
            }
          : {
              type: 'message',
              role: 'assistant',
              id: `m-${run}-${n}`,
              content: [{ type: 'output_text', text: turn.say }],
            };
    const id = `r-${run}-${n}`;
    const usage = {
      input_tokens: 100,
      input_tokens_details: { cached_tokens: 40 },
      output_tokens: 10,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 110,
    };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const [type, more] of [
      ['response.created', { response: { id } }],
      ['response.output_item.done', { output_index: 0, item }],
      ['response.completed', { response: { id, usage } }],
    ] as const)
      res.write(`event: ${type}\ndata: ${J({ type, ...more })}\n\n`);
    res.end();
  };

  const server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (d: Buffer) => parts.push(d));
    req.on('end', () => {
      if (!req.url?.includes('/responses')) {
        // The list of models: Codex knows the real names itself.
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end('{"models":[]}');
      }
      const text = Buffer.concat(parts).toString('utf8');
      sent.push(text);
      answer(JSON.parse(text), res);
    });
  });
  await new Promise<void>((ok, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ok);
  });
  const { port } = server.address() as AddressInfo;

  return {
    args: [
      "model_provider='standin'",
      `model_providers.standin={name='standin',base_url='http://127.0.0.1:${port}/v1',wire_api='responses',request_max_retries=0,stream_max_retries=0}`,
    ].flatMap((setting) => ['-c', setting]),
    tried: () => tried,
    requests: () => sent.length,
    offered: () => [...offered],
    wasSent: (text) => sent.some((body) => body.includes(inJson(text))),
    timesSent: (text) => (sent.at(-1) ?? '').split(inJson(text)).length - 1,
    close: () =>
      new Promise((ok) => {
        server.close(() => ok());
        server.closeAllConnections();
      }),
  };
}
