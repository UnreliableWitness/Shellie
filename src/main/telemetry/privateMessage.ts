/** The private messages of late, each with the sentence telemetry gets in its place; the oldest goes first. */
const known = new Map<string, string>();
const KNOWN_MAX = 200;
/** A message is known by its start: what shows it may cut it, or say more after it. */
const START = 40;
/** One this short can stand in any text, so it is only taken for the message at the end of one. */
const SHORT = 12;
/** Where the calls of a stack begin, after its message. */
const FRAMES = '\n    at ';

/**
 * An error whose message names what never leaves the machine (pages, kinds, a module file, a colleague, a proposal's
 * title, a folder): the person is shown `message`, telemetry gets `publicMessage`, a fixed sentence. The telemetry
 * client sees to that (`withoutPrivate`), whoever reports the message: the failed call, the log, or a notice.
 */
export class PrivateMessageError extends Error {
  constructor(
    message: string,
    readonly publicMessage: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    const text = message.trim();
    if (text === '') return;
    known.delete(text);
    known.set(text, publicMessage);
    if (known.size > KNOWN_MAX) known.delete([...known.keys()][0]);
  }
}

/** `text` with each private message in it, and what follows it up to the calls of a stack, as its fixed sentence. */
export function withoutPrivate(text: string): string {
  let out = text;
  for (const [message, said] of known) {
    const start = message.slice(0, START);
    let at = out.indexOf(start);
    while (at !== -1) {
      const frames = out.indexOf(FRAMES, at);
      const rest = frames === -1 ? '' : out.slice(frames);
      if (
        message.length >= SHORT ||
        out.slice(at, frames === -1 ? undefined : frames).trim() === message
      ) {
        out = out.slice(0, at) + said + rest;
        at = out.indexOf(start, at + said.length);
      } else at = out.indexOf(start, at + 1);
    }
  }
  return out;
}
