import {
  failsOf,
  isWorse,
  partKey,
  type LivePulse,
  type LiveRunning,
  type Now,
  type Usual,
} from '../../shared/liveRunning';
import { plural } from '../../shared/text';

/**
 * What is worth a look in what runs: what fails or is slow, what is silent, and where most of the traffic goes. From the
 * figures of now, or from what is usual while those are not known. Pure.
 */

type Finding = {
  /** Of a service its key, of a call `partKey` of both. */
  key: string;
  /** Where to look: the service, or both ends of the call. */
  ends: string[];
  tone: 'bad' | 'wait' | 'plain';
  title: string;
  text: string;
  /** On the line itself; null for a service, which says it on its sheet. */
  tag: string | null;
};
export type Health = {
  findings: Finding[];
  /** From 0 to 1, how much of the traffic a service, a system or a call has. */
  heat: ReadonlyMap<string, number>;
  /** The calls of the busiest path. */
  path: ReadonlySet<string>;
  slow: ReadonlySet<string>;
  says: { text: string; tone: 'bad' | 'wait' | 'good' | 'dim' };
};

/** A call that takes this long is slow, whatever is usual. */
const SLOW_MS = 500;
/** The slowest is told of from here on, also when it is not slow. */
const WORTH_MS = 200;
/** So many requests are to be expected in the minutes of now before none at all is worth a word. */
const EXPECTED = 20;
const MOST = 6;

/** Clearly slower than usual: twice, and by more than somebody would call noise. */
export const isSlower = (n: Now, usual: Usual | null): boolean =>
  n.times >= 5 &&
  n.ms !== null &&
  usual !== null &&
  usual.ms !== null &&
  n.ms >= 2 * usual.ms &&
  n.ms - usual.ms >= 50;

export const took = (ms: number): string =>
  ms >= 1000 ? `${Number((ms / 1000).toFixed(1))} s` : `${Math.round(ms)} ms`;
export const percent = (n: number): string =>
  n > 0 && n < 1 ? 'under 1%' : `${Math.round(n)}%`;
/** None in the minutes of now, where a usual day has enough of them to expect some. */
export const isSilent = (
  n: Now | undefined,
  usual: Usual | null,
  minutes: number,
): boolean =>
  n?.times === 0 &&
  usual !== null &&
  !usual.quiet &&
  (usual.perDay / 1440) * minutes >= EXPECTED;
/** A figure with no more digits than somebody reads. */
export const about = (n: number): string =>
  (n >= 10 ? Math.round(n) : Number(n.toFixed(1))).toLocaleString('en-GB');

/** Ten times as much is a step, not ten steps: else all but the busiest would lie flat. */
function heatOf(rates: ReadonlyMap<string, number>): [string, number][] {
  const most = Math.log1p(Math.max(0, ...rates.values()) * 60);
  return [...rates].map(([k, r]) => [
    k,
    most > 0 ? (Math.log1p(r * 60) / most) ** 2 : 0,
  ]);
}

export function healthOf(running: LiveRunning, p: LivePulse | null): Health {
  const minutes = p ? Math.max(1, (p.to - p.from) / 60) : 1;
  const rateOf = (n: Now | undefined, u: Usual | null) =>
    p ? (n?.times ?? 0) / minutes : (u?.perDay ?? 0) / 1440;
  const nameOf = new Map(
    [...running.services, ...running.systems].map((x) => [x.key, x.name]),
  );
  const calls = running.services.flatMap((s) =>
    s.calls.map((usual) => {
      const key = partKey(s.key, usual.to);
      const now = p?.calls[key];
      return {
        key,
        from: s.key,
        to: usual.to,
        usual,
        now,
        rate: rateOf(now, usual),
        ms: p ? (now && now.times > 0 ? now.ms : null) : usual.ms,
        name: `${s.name} to ${nameOf.get(usual.to) ?? usual.to}`,
      };
    }),
  );

  // How much each is asked: by its own log, else by what is known to call it.
  const asked = new Map<string, number>();
  for (const c of calls) asked.set(c.to, (asked.get(c.to) ?? 0) + c.rate);
  const services = new Map(
    running.services.map((s) => [
      s.key,
      s.usual ? rateOf(p?.services[s.key], s.usual) : (asked.get(s.key) ?? 0),
    ]),
  );
  const systems = new Map(
    running.systems.map((s) => [s.key, asked.get(s.key) ?? 0]),
  );
  const heat = new Map([
    ...heatOf(services),
    ...heatOf(systems),
    ...heatOf(new Map(calls.map((c) => [c.key, c.rate]))),
  ]);

  // From the service that is asked most, each time along the call that is made most.
  const path = new Set<string>();
  const [first] = [...services].toSorted((a, b) => b[1] - a[1]);
  const steps = first && first[1] > 0 ? [first[0]] : [];
  for (let at = steps[0]; at !== undefined;) {
    const [next] = calls
      .filter((c) => c.from === at && c.rate > 0 && !steps.includes(c.to))
      .toSorted((a, b) => b.rate - a.rate);
    if (next) {
      path.add(next.key);
      steps.push(next.to);
    }
    at = next?.to;
  }

  const findings: Finding[] = [];
  const failing = running.services.flatMap((s) => {
    const n = p?.services[s.key];
    return n && isWorse(n, s.usual) ? [{ s, n }] : [];
  });
  for (const { s, n } of failing.toSorted(
    (a, b) => failsOf(b.n) - failsOf(a.n),
  ))
    findings.push({
      key: s.key,
      ends: [s.key],
      tone: 'bad',
      title: `${s.name} fails more`,
      text: `${percent(failsOf(n))} of its requests, usually ${percent(s.usual?.fails ?? 0)}`,
      tag: null,
    });
  for (const c of calls)
    if (c.now && isWorse(c.now, c.usual))
      findings.push({
        key: c.key,
        ends: [c.from, c.to],
        tone: 'bad',
        title: 'A call that fails',
        text: `${c.name}: ${percent(failsOf(c.now))}, usually ${percent(c.usual.fails)}`,
        tag: `${percent(failsOf(c.now))} fail`,
      });
  const slow = new Set<string>();
  let slower = 0;
  for (const s of running.services) {
    const n = p?.services[s.key];
    if (!n || !isSlower(n, s.usual)) continue;
    slower++;
    slow.add(s.key);
    findings.push({
      key: s.key,
      ends: [s.key],
      tone: 'wait',
      title: `${s.name} is slower`,
      text: `${took(n.ms!)} a request, usually ${took(s.usual!.ms!)}`,
      tag: null,
    });
  }
  let silent = 0;
  for (const s of running.services) {
    const n = p?.services[s.key];
    if (!isSilent(n, s.usual, minutes)) continue;
    const expected = (s.usual!.perDay / 1440) * minutes;
    silent++;
    findings.push({
      key: s.key,
      ends: [s.key],
      tone: 'wait',
      title: `${s.name} is silent`,
      text: `No requests in ${Math.round(minutes)} minutes, on a usual day about ${about(expected)}`,
      tag: null,
    });
  }
  for (const c of calls)
    if (
      c.ms !== null &&
      (c.ms >= SLOW_MS || (c.now && isSlower(c.now, c.usual)))
    )
      slow.add(c.key);
  const [slowest] = calls
    // One that fails is told of already.
    .filter(
      (c) =>
        c.ms !== null && c.rate > 0 && !findings.some((f) => f.key === c.key),
    )
    .toSorted((a, b) => b.ms! - a.ms!);
  if (slowest && slowest.ms! >= WORTH_MS)
    findings.push({
      key: slowest.key,
      ends: [slowest.from, slowest.to],
      tone: slow.has(slowest.key) ? 'wait' : 'plain',
      title: 'A slow call',
      text: `${slowest.name}: ${took(slowest.ms!)}`,
      tag: slow.has(slowest.key) ? took(slowest.ms!) : null,
    });
  if (first && steps.length > 1)
    findings.push({
      key: 'path',
      ends: steps,
      tone: 'plain',
      title: 'The busiest path',
      text: `${steps.map((k) => nameOf.get(k) ?? k).join(' to ')}, ${p ? `${about(first[1])} requests a minute` : `${about(first[1] * 1440)} requests a day`}`,
      tag: null,
    });

  const all = running.services.length;
  const parts = [
    failing.length > 0 && `${failing.length} fail more than usual`,
    slower > 0 && `${slower} ${slower === 1 ? 'is' : 'are'} slower`,
    silent > 0 && `${silent} ${silent === 1 ? 'is' : 'are'} silent`,
  ].filter((x): x is string => x !== false);
  return {
    findings: findings.slice(0, MOST),
    heat,
    path,
    slow,
    says: !p
      ? {
          text: `${plural(all, 'service')}, ${plural(running.systems.length, 'system')}.`,
          tone: 'dim',
        }
      : parts.length > 0
        ? {
            text: `Of ${plural(all, 'service')} ${parts.join(', ').replace(/^1 fail /, '1 fails ')}.`,
            tone: failing.length > 0 ? 'bad' : 'wait',
          }
        : { text: 'Nothing is worse than usual.', tone: 'good' },
  };
}
