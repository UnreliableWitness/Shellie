/**
 * What a bot's own route may do in another system (`waysAnswer.ts`): read, by a command or a tool that is known to only
 * read. As in `localWork.ts` this is a list of what may pass: what is not named here refuses the whole route, which
 * costs one lost idea. No sign-in stands in such a command, and a way holds no real value of what was read, only what
 * stands for it: `/orders/{id}`.
 */
import type { DigestLine } from '../../sessions/workDigest';

/** Words, or what stands between quotes; null for a line with anything a shell would do more with. */
function wordsOf(command: string): string[] | null {
  const words: string[] = [];
  const piece = /\s*(?:"([^"$`\\]*)"|'([^']*)'|([^\s"'`$;&|<>()\\]+))(?=\s|$)/y;
  while (piece.lastIndex < command.trimEnd().length) {
    const m = piece.exec(command);
    if (!m) return null;
    words.push(m[1] ?? m[2] ?? m[3]);
  }
  return words;
}

const PLAIN = /^(?:\{[a-z][a-z0-9_-]{0,30}\}|[A-Za-z0-9_][A-Za-z0-9_.:/,=-]*)$/;
/** An address without a sign-in or a fragment. */
const ADDRESS =
  /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[A-Za-z0-9_.~{}/-]*)?(?:\?[A-Za-z0-9_.~{}=&-]*)?$/;
/** What names a secret, whatever command shows it. */
const SECRET =
  /secret|password|passwd|credential|token|keys?\b|vault|connection/i;

/** `curl` without a method, a body, a file or a header that could carry a sign-in. */
const isCurl = (args: string[]): boolean => {
  const left = [...args];
  let addresses = 0;
  for (let a = left.shift(); a !== undefined; a = left.shift()) {
    if (a === '-H') {
      if (!/^accept: [a-z0-9/+.-]+$/i.test(left.shift() ?? '')) return false;
    } else if (ADDRESS.test(a)) addresses += 1;
    else if (!/^-[sSfiL]+$/.test(a)) return false;
  }
  return addresses === 1;
};

/** The words before the first flag, and whether all others are plain. */
const verbOf = (args: string[]): { verbs: string[]; plain: boolean } => {
  const at = args.findIndex((a) => a.startsWith('-'));
  return {
    verbs: at < 0 ? args : args.slice(0, at),
    plain: args.every((a) => PLAIN.test(a.replace(/^--?(?=[a-z])/i, ''))),
  };
};
const isGh = (args: string[]): boolean =>
  /^(?:pr|issue|run|release|repo|workflow)$/.test(args[0] ?? '') &&
  /^(?:view|list|diff|status|checks)$/.test(args[1] ?? '') &&
  verbOf(args).plain;
const isAz = (args: string[]): boolean => {
  const { verbs, plain } = verbOf(args);
  return plain && verbs.length > 1 && /^(?:show|list)$/.test(verbs.at(-1)!);
};
const isKubectl = (args: string[]): boolean =>
  /^(?:get|describe|logs)$/.test(args[0] ?? '') && verbOf(args).plain;

const READS: Readonly<Record<string, (args: string[]) => boolean>> = {
  curl: isCurl,
  gh: isGh,
  az: isAz,
  kubectl: isKubectl,
};
/** What may stand behind it: these pick from what was read. */
const PICKS =
  /\s*\|\s*(?:jq (?:-r )?'?\.[A-Za-z0-9_.[\]]*'?|head(?: -n? ?\d+)?)$/;

/** Whether a shell command only reads from another system. */
export function isReadCommand(command: string): boolean {
  const [name = '', ...args] = wordsOf(command.replace(PICKS, '')) ?? [];
  return (
    Object.hasOwn(READS, name) && !SECRET.test(command) && READS[name](args)
  );
}

/** The words of a tool's name. */
const partsOf = (name: string): string[] =>
  name
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z]+/);
const READING = new Set(
  'get list read search query show view find describe fetch'.split(' '),
);
const WRITING =
  /^(?:create|update|delete|write|set|add|post|send|put|remove|run|exec|execute|trigger|start|stop|edit|move|merge|approve|assign|close|open|upload|import|restart|deploy|sql|token|tokens|secret|secrets|password|credential|credentials|key|keys)$/;
/** Whether a connected server's tool says by its name that it reads. */
const isReadTool = (tool: string): boolean => {
  const name = /^mcp__.+?__([A-Za-z0-9_-]+)$/.exec(tool)?.[1];
  if (name === undefined) return false;
  const parts = partsOf(name);
  return (
    parts.some((p) => READING.has(p)) && !parts.some((p) => WRITING.test(p))
  );
};

/** Whether a line of the digest is such a command shown whole, an address that was fetched, or such a tool. */
export function isReadRun(line: DigestLine): boolean {
  if (line.who !== 'Ran' || line.partial) return false;
  const [, tool, said] = /^([^:\s]+)(?:: (.*))?$/.exec(line.text) ?? [];
  if (tool === undefined) return false;
  if (said === undefined) return isReadTool(tool);
  if (tool === 'WebFetch') return ADDRESS.test(said);
  return /^(?:Bash|PowerShell)$/.test(tool) && isReadCommand(said);
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-/i;
/**
 * Whether a text names one real record or person where `{id}` should stand: a number of its own in a command, a longer
 * one anywhere, an id, a mail address, or a value asked for in an address.
 */
export function hasRealValue(text: string): boolean {
  const asked = [...text.matchAll(/[?&]([\w.-]+)=([^&\s`'"]*)/g)];
  return (
    /[^\s@]@[^\s@]+\.[a-z]/i.test(text) ||
    UUID.test(text) ||
    /\b(?=[0-9a-f]*\d)[0-9a-f]{12,}\b/i.test(text) ||
    /(?<![\w.:-])\d{4,}(?![\w-]|\.\d)/.test(text) ||
    /\/\d+(?=[/?\s`'"]|$)/.test(text) ||
    /\b(?:view|diff|checks|logs) \d+\b/.test(text) ||
    asked.some(([, name, v]) => name !== 'api-version' && !/^\{.+\}$/.test(v))
  );
}
