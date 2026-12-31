import http from 'node:http';

export type Tool = { name: string; args: Record<string, unknown> };
export type Step = {
  tools?: Tool[];
  text?: string;
  status?: number;
  body?: unknown;
};
/** A step that is only known once the ones before it have been answered. */
export type LateStep = () => Step;

/** A model for a real OpenCode, on this computer, that answers with one step of a script a request, in the words of the OpenAI protocol. */
export function fakeModel() {
  let steps: (Step | LateStep)[] = [];
  let helper: (Step | LateStep)[] = [];
  const seen: { tools: string[]; text: string }[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const asked = JSON.parse(body) as {
        messages: { role: string; content: unknown }[];
        tools?: { function: { name: string } }[];
      };
      const first = asked.messages.find((m) => m.role === 'user');
      const sub = JSON.stringify(first?.content ?? '').includes('SUBTASK');
      seen.push({
        tools: (asked.tools ?? []).map((t) => t.function.name),
        text: JSON.stringify(asked.messages),
      });
      const next = (sub ? helper : steps).shift() ?? { text: 'the end' };
      const s = typeof next === 'function' ? next() : next;
      if (s.status) {
        res.writeHead(s.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(s.body));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const say = (over: unknown) =>
        res.write(
          `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'm1', ...(over as object) })}\n\n`,
        );
      const delta = (d: unknown, finish: string | null = null) =>
        say({ choices: [{ index: 0, delta: d, finish_reason: finish }] });
      delta({ role: 'assistant', content: s.text ?? '' });
      s.tools?.forEach((t, index) =>
        delta({
          tool_calls: [
            {
              index,
              id: `call_${seen.length}_${index}`,
              type: 'function',
              function: { name: t.name, arguments: JSON.stringify(t.args) },
            },
          ],
        }),
      );
      delta({}, s.tools ? 'tool_calls' : 'stop');
      say({
        choices: [],
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 50,
          total_tokens: 1050,
          completion_tokens_details: { reasoning_tokens: 30 },
        },
      });
      res.end('data: [DONE]\n\n');
    });
  });
  return {
    server,
    seen,
    play: (s: (Step | LateStep)[], h: Step[] = []) => {
      steps = s;
      helper = h;
      seen.length = 0;
    },
  };
}
