// Tries a proposed rule on past work before the owner sees it: the same agent answers the same old case once as it is
// now and once with the rule, in a checkout of the code as it was then, and a third run that does not know which is
// which says whether each answer holds what was expected. One run each, so it is a sign, not a proof.
import { applyLearned } from './learned.mjs';
import { isClean } from './lookback-facts.mjs';

/** Triage and review answer read-only and can be repeated whole; an implementer is asked for its plan. */
export const REPLAYED = ['triage', 'review', 'implement'];
/** What goes into the pull request; the others are only told about. */
export const KEPT = ['helped', 'untested', 'not-run'];

export const TEST_WORDS = {
  helped:
    'tried on past work: the answer missed it without the rule and had it with the rule',
  untested: 'not tried: this agent’s work cannot be repeated on a past case',
  'not-run': 'not tried: the trial could not run',
  'already-right': 'the agent gets the case right without the rule',
  'no-help': 'the rule did not change the answer',
  worse: 'the answer was right without the rule and wrong with it',
  'control-failed': 'with the rule, a case that went well before goes wrong',
};

/** @param {boolean} before @param {boolean} after */
export const outcome = (before, after) =>
  after ? (before ? 'already-right' : 'helped') : before ? 'worse' : 'no-help';

/** A case that went well, for the agent the rule is for: the rule must not spoil it. */
export function controlFor(kind, facts, not) {
  const p = facts.prs.find(
    (x) => isClean(x) && x.issue && x.pr !== not && x.issue !== not,
  );
  if (!p) return null;
  return kind === 'triage'
    ? { kind, number: p.issue }
    : kind === 'review' && p.reviewedSha
      ? { kind, number: p.pr }
      : null;
}
const controlHolds = (kind, answer) =>
  kind === 'triage'
    ? answer.decision === 'ready'
    : (answer.findings ?? []).every((f) => f.severity === 'minor');

/**
 * @param {{ changes: any[], facts: any, skills: Record<string, string>,
 *   load: (c: { kind: string, number: number }) => Promise<any>,
 *   ask: (input: any, skill: string) => Promise<any>,
 *   judge: (o: { expect: string, a: any, b: any }) => Promise<any>,
 *   mayRun: () => boolean, onRun: (r: any) => void, today: string, max: number }} o
 *   `load`: a case's prompt and checkout; `ask`: one run on it, `judge`: one comparison, both as runClaude answers
 * @returns {Promise<any[]>} the changes, each with `test`
 */
export async function replayAll({
  changes,
  facts,
  skills,
  load,
  ask,
  judge,
  mayRun,
  onRun,
  today,
  max,
}) {
  // every case is fetched first: the GitHub token does not live as long as the runs take
  const prepared = [];
  for (const c of changes) {
    const at = c.action === 'add' && c.case;
    // the case must be one of the agent the rule is for; a rule for the code is tried on whichever kind it names
    if (!at || (c.agent !== at.kind && c.agent !== 'repository')) {
      prepared.push({ c });
      continue;
    }
    const control = controlFor(at.kind, facts, at.number);
    prepared.push({
      c,
      input: await load(at).catch(() => null),
      control: control && (await load(control).catch(() => null)),
    });
  }
  const run = async (fn) => {
    if (!mayRun()) return null;
    const r = await fn();
    onRun(r);
    return r.ok ? r.output : null;
  };

  const out = [];
  for (const { c, input, control } of prepared) {
    const done = (test) => out.push({ ...c, test });
    if (input === undefined) {
      done('untested');
      continue;
    }
    if (!input) {
      done('not-run');
      continue;
    }
    const old = skills[c.case.kind];
    // a rule for the repository reaches the agent beside its skill; for the trial it stands in the skill
    const candidate = applyLearned(c.case.kind, old, [c], {
      today,
      max: max + 1,
    }).text;
    const [before, after] = await Promise.all([
      run(() => ask(input, old)),
      run(() => ask(input, candidate)),
    ]);
    if (!before || !after) {
      done('not-run');
      continue;
    }
    // which one is A changes from case to case, so a judge that leans to one side does not always lean to the rule
    const swap = c.case.number % 2 === 1;
    const j = await run(() =>
      judge({
        expect: c.case.expect,
        a: swap ? after : before,
        b: swap ? before : after,
      }),
    );
    if (typeof j?.a !== 'boolean' || typeof j?.b !== 'boolean') {
      done('not-run');
      continue;
    }
    const result = outcome(swap ? j.b : j.a, swap ? j.a : j.b);
    if (result === 'helped' && control) {
      const kept = await run(() => ask(control, candidate));
      if (kept && !controlHolds(c.case.kind, kept)) {
        done('control-failed');
        continue;
      }
    }
    done(result);
  }
  return out;
}
