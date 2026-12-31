import type { Tool, ToolAnswer } from '../../agents/fileTools';
import { startToolServer } from '../../agents/toolServer';
import {
  LOOK_LIMITS,
  LOOK_QUESTIONS,
  LookAskSchema,
  LookFailed,
  type LookAsk,
} from './azureLook';

/** Its name for the agents: Claude Code calls the tool `mcp__shellie__read_log`, OpenCode `shellie_read_log`. */
export const LOOK_SERVER = 'shellie';
export const LOOK_TOOL = 'read_log';
const LOOKS_MAX = 10;
const BODY_MAX = 64 * 1024;

export type LookServer = {
  url: string;
  /** What the agent has to send along; it is new for each look. */
  headers: { authorization: string };
  /** How often it asked, also for what was refused. */
  asked: () => number;
  close: () => Promise<void>;
};

/**
 * The one way out of an agent that looks: a tool server for one agent, with one tool that reads.
 */
export async function startLookServer(o: {
  /** The names it may ask for. */
  logs: string[];
  read: (ask: LookAsk) => string | Promise<string>;
  max?: number;
}): Promise<LookServer> {
  const max = o.max ?? LOOKS_MAX;
  const names = o.logs;
  let asked = 0;

  const tool: Omit<Tool, 'call'> = {
    name: LOOK_TOOL,
    description: `Reads the log of a running app. It only reads. At most ${max} times. The logs: ${names.join(', ')}.`,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['log', 'question'],
      properties: {
        log: { type: 'string', enum: names },
        question: {
          type: 'string',
          enum: [...LOOK_QUESTIONS],
          description:
            'errors: what was thrown, with where in the code. failed-requests: which calls to the app failed. slow: which calls take long.',
        },
        hours: {
          type: 'integer',
          minimum: 1,
          maximum: LOOK_LIMITS.hours,
          description: 'How far back to look; 24 when left out.',
        },
        word: {
          type: 'string',
          maxLength: LOOK_LIMITS.word,
          description:
            'Only what has this in it: a word of an error, a method or a route.',
        },
      },
    },
  };

  const call = async (args: unknown): Promise<ToolAnswer> => {
    const say = (text: string, isError?: true): ToolAnswer => ({
      text,
      isError,
    });
    if (asked >= max)
      return say('You have looked as often as you may. Go on with it.', true);
    asked += 1;
    const ask = LookAskSchema.safeParse(args);
    if (!ask.success || !names.includes(ask.data.log))
      return say(
        'That cannot be asked. Use the names and questions of the tool; a word has only letters, digits, spaces and _ . / -',
        true,
      );
    try {
      return say(await o.read(ask.data));
    } catch (e) {
      return say(
        e instanceof LookFailed ? e.message : 'The log could not be read.',
        true,
      );
    }
  };

  const server = await startToolServer({
    name: LOOK_SERVER,
    tools: [{ ...tool, call }],
    maxBody: BODY_MAX,
  });
  return {
    url: server.url,
    headers: { authorization: `Bearer ${server.token}` },
    asked: () => asked,
    close: server.close,
  };
}
