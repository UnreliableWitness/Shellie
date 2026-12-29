import { cleanLine } from '../../../bots/look/cleanLine';
import { isSecretValue } from '../clean';

/** What stands in a route in the place of a number, an id, a mail address or a long code. */
export const ID = ':id';
/** What stands in a route in a place that takes many different values. */
export const VALUE = ':value';

/** A place of a route with more different values than this is looked at as values. */
const MANY = 20;
/** With more than this it is values, however often each is asked. */
const TOO_MANY = 60;
const LONGEST = 40;
const MOST_PLACES = 20;

const METHOD = /^([A-Z]{3,7}) +(?=\S)/;
/** What a framework writes behind the name of an action: the names of what it takes. */
const TAKES = / \[[\w,/ ]*\]$/;
/** A place the framework itself left open: `{orderId}`, `[id]`. */
const OPEN = /^(?:\{[\w:*?.-]+\}|\[\w+\]|:[a-z]\w*)$/i;
/** A word of a route: letters, digits and the signs in names. */
const WORD = /^[\w.~$*!,()-]+$/;

/** Whether a word is made of a code: letters and digits that are all hexadecimal, 6 long or more. */
const isCode = (w: string) =>
  /^[0-9a-f]{6,}$/i.test(w) && /\d/.test(w) && /[a-f]/i.test(w);

/** Whether a part of a computer's name is of one customer or case. `s3`, `eu-west-1` and `orders-v2` are none. */
export const isOneCase = (part: string): boolean =>
  part.replace(/\D/g, '').length >= 3 ||
  /^\d+$/.test(part) ||
  part.length > LONGEST ||
  part.split(/[-_]/).some(isCode) ||
  isSecretValue(part) ||
  cleanLine(part) !== part;

/** One place of a route: itself, or `:id` when it can be somebody's or of one case. */
function cleanPlace(raw: string): string {
  if (raw === '' || OPEN.test(raw)) return raw;
  let word: string;
  try {
    word = decodeURIComponent(raw);
  } catch {
    return ID;
  }
  if (!WORD.test(word) || word.length > LONGEST) return ID;
  // `v2` and `v1.0` say which version of an api it is; `oauth2` is a word. Any other number is one case: `inv-12`, `a7`.
  const pieces = word.replace(/^v\d{1,2}(?:\.\d{1,2})*(?![a-z\d])/i, '');
  if (pieces.replace(/\D/g, '').length >= 2) return ID;
  if (/(?<![a-z\d])[a-z]?\d(?![a-z\d])/i.test(pieces)) return ID;
  if (word.split(/[-_.~]/).some(isCode)) return ID;
  return isSecretValue(word) || cleanLine(word) !== word ? ID : word;
}

/**
 * The name of a request without what is of one case or person: `GET /order/1234?x=1` is `GET /order/:id`. Null for a
 * name that is empty, or that nothing safe can be made of. The same again for a name it gave.
 */
export function cleanRoute(name: string): string | null {
  const said = name.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim();
  if (said === '' || said.length > 1000) return null;
  const method = METHOD.exec(said)?.[1];
  const takes = TAKES.exec(said)?.[0] ?? '';
  const rest = said
    .slice(method ? said.indexOf(' ') : 0, said.length - takes.length)
    .trim()
    .replace(/^[a-z]+:\/\/[^/?#]*/i, '')
    .split(/[?#;]/)[0];
  const places = (rest === '' ? '/' : rest).split('/');
  if (places.length > MOST_PLACES) return null;
  // A secret can stand over more than one word (`password = abc`). In a path each place is looked at by itself: a long
  // path read as one word looks like a key.
  if (places.length === 1 && isSecretValue(rest)) return null;
  // A name without a path is the name of a function: more than one word is no harm there.
  const clean =
    places.length === 1
      ? places[0].trim().split(/\s+/).map(cleanPlace).join(' ')
      : places.map((p) => cleanPlace(p.trim())).join('/');
  return `${method ? `${method} ` : ''}${clean}${takes}`;
}

/** A route as it was asked; `often`: it is asked often enough to be named by itself. */
export type AskedRoute = { name: string; often: boolean };

type Split = { method: string; places: string[] };

/** A path as its places; null for a name that is no path, or in which the framework left the places open itself. */
function split(name: string): Split | null {
  const method = METHOD.exec(name)?.[1] ?? '';
  const path = method ? name.slice(method.length).trim() : name;
  if (!path.startsWith('/') || /[{[]/.test(path)) return null;
  return { method, places: path.slice(1).split('/') };
}
const join = (s: Split) =>
  `${s.method ? `${s.method} ` : ''}/${s.places.join('/')}`;

const fits = (pattern: Split, s: Split) =>
  pattern.method === s.method &&
  pattern.places.length === s.places.length &&
  pattern.places.every((p, i) => p === VALUE || p === s.places[i]);

/**
 * Each name with the places that take many different values as `:value`. Such a place has more than 20 values of which
 * less than half are asked often (names of customers), or more than 60; an api has many routes too, but most are used.
 * All its values go, also one that is asked often. `known`: the routes the brain has; a name that fits one with a
 * `:value` takes it, however few values came this time.
 */
export function foldRoutes(
  asked: readonly AskedRoute[],
  known: readonly string[],
): Map<string, string> {
  const patterns = known.flatMap((k) => {
    const s = split(k);
    return s?.places.includes(VALUE) ? [s] : [];
  });
  const out = new Map<string, string>();
  const paths: { name: string; often: boolean; s: Split }[] = [];
  for (const { name, often } of asked) {
    const s = split(name);
    if (!s) {
      out.set(name, name);
      continue;
    }
    const pattern = patterns.find((p) => fits(p, s));
    paths.push({ name, often, s: pattern ? { ...pattern } : s });
  }
  const deepest = Math.max(0, ...paths.map((p) => p.s.places.length));
  for (let at = 0; at < deepest; at++) {
    // The places so far are folded already: what leads to this one is the same for all values of an earlier one.
    const groups = new Map<string, typeof paths>();
    for (const p of paths) {
      if (at >= p.s.places.length) continue;
      const key = `${p.s.method} ${p.s.places.slice(0, at).join('/')}`;
      const group = groups.get(key);
      if (group) group.push(p);
      else groups.set(key, [p]);
    }
    for (const group of groups.values()) {
      const values = new Map<string, boolean>();
      for (const p of group) {
        const v = p.s.places[at];
        if (v === ID || v === VALUE || v === '') continue;
        values.set(v, (values.get(v) ?? false) || p.often);
      }
      const often = [...values.values()].filter(Boolean).length;
      if (
        values.size > TOO_MANY ||
        (values.size > MANY && often * 2 < values.size)
      )
        for (const p of group)
          if (values.has(p.s.places[at]))
            p.s = {
              ...p.s,
              places: p.s.places.map((x, i) => (i === at ? VALUE : x)),
            };
    }
  }
  for (const p of paths) out.set(p.name, join(p.s));
  return out;
}
