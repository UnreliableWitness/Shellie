/** The private messages of late, each with the sentence telemetry gets in its place; the oldest goes first. */
const known = new Map<string, string>();
const KNOWN_MAX = 200;
/** Of a message that was cut, at least this much must be left to know it by. */
const CUT_MIN = 20;
/** A whole message this short can stand in any text, so it is only taken for the message at the end of one. */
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

/** `text` with each private message in it, whole or cut off at the end, as its fixed sentence. */
export function withoutPrivate(text: string): string {
  let out = text;
  // The longest first: a shorter one can be the start of it.
  for (const [message, said] of [...known].sort(
    ([a], [b]) => b.length - a.length,
  )) {
    if (message.length >= SHORT) out = out.split(message).join(said);
    const frames = out.indexOf(FRAMES);
    const head = frames === -1 ? out : out.slice(0, frames);
    const at = endsInside(head, message);
    if (at !== -1)
      out = head.slice(0, at) + said + (frames === -1 ? '' : out.slice(frames));
  }
  return out;
}

/** Where `text` begins with `message` and ends before it does, or with it; -1 when it does not. */
function endsInside(text: string, message: string): number {
  const shown = text.trimEnd();
  // The sign that it was cut is not of the message.
  const end = shown.endsWith('…') ? shown.slice(0, -1).trimEnd() : shown;
  if (end.endsWith(message)) return end.length - message.length;
  const start = message.slice(0, CUT_MIN);
  for (let at = end.indexOf(start); at !== -1; at = end.indexOf(start, at + 1))
    if (end.length - at >= CUT_MIN && message.startsWith(end.slice(at)))
      return at;
  return -1;
}
