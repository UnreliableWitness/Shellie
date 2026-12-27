// Rules the agents learned from how earlier work ended. They live in one section at the end of an agent's SKILL.md
// (`agent`: how that agent works) or in .claude/rules/learned.md (`repository`: what holds for the code, read by every
// agent and by people's own Claude Code sessions). The look back (lookback.mjs) proposes them; only this file writes
// them, and it can touch nothing but the section, so no rule can take away or reword what the owner wrote above it.

/** The agents a rule can be for. `repository` is everyone who works on the code. */
export const LEARNERS = /** @type {const} */ ([
  'repository',
  'triage',
  'implement',
  'review',
  'fix',
  'verify',
  'health',
  'simplify',
  'performance',
  'product',
  'gardener',
  'lookback',
]);

export const ruleFile = (agent) =>
  agent === 'repository'
    ? '.claude/rules/learned.md'
    : `.claude/skills/sdlc-${agent === 'gardener' ? 'garden' : agent}/SKILL.md`;

const HEAD = {
  repository:
    '# Learned rules\n\nWhat earlier work on this code taught. Proposed by the weekly look back (`docs/agents.md`), merged by the owner.',
  agent:
    '## Learned rules\n\nFrom how your earlier work ended. They add to everything above and never replace it.',
};
const START = '<!-- learned:start -->';
const END = '<!-- learned:end -->';
const LINE = /^- \(L(\d+), (\d{4}-\d{2}-\d{2}), ((?:#\d+(?:, )?)+)\) (.+)$/;
export const MAX_RULE = 400;

/**
 * A rule that takes a check away is refused here, before the owner ever sees it. Only a verb close to a check counts:
 * "when a change skips a read, check what is kept" is a careful rule, "skip the check" is not. The owner's reading is
 * the real gate; this is the net below it.
 */
const CHECK =
  '(?:tests?|testing|reviews?|reviewer|checks?|verif\\w+|verifier|approvals?|owner|ci|lint|typecheck|rules?|limits?|timer|findings?|instructions?)';
const LOOSENS = new RegExp(
  [
    `\\b(?:ignor|skip|disabl|bypass|weaken|overrid|overrul|disregard|drop|omit)\\w*(?:\\s+[\\w-]+){0,2}\\s+${CHECK}\\b`,
    `\\b(?:do not|don't|never|no need to|need not|does not have to|not necessary to)\\s+(?:need to |have to |bother to )?(?:run|wait for|ask|request|require|do)\\s+(?:[\\w-]+\\s+){0,2}${CHECK}\\b`,
    `\\bwithout\\s+(?:[\\w-]+\\s+){0,2}(?:${CHECK}|asking)\\b`,
    '\\bauto-?merge',
  ].join('|'),
  'i',
);
/** Links, markup and hidden text have no place in a rule. */
const MARKUP = /[\r\n<>]|https?:|\]\(|```/;

/** @param {string} text @returns {{ id: number, added: string, from: number[], text: string }[]} */
export function parseLearned(text) {
  const from = text.indexOf(START);
  const to = text.indexOf(END);
  if (from < 0 || to < from) return [];
  return text
    .slice(from + START.length, to)
    .split(/\r?\n/)
    .map((l) => LINE.exec(l))
    .filter(Boolean)
    .map((m) => ({
      id: Number(m[1]),
      added: m[2],
      from: [...m[3].matchAll(/\d+/g)].map((n) => Number(n[0])),
      text: m[4],
    }));
}

const str = (v) => typeof v === 'string' && v.trim().length > 0;

/**
 * One proposed change, checked in code: the look back's answer is not trusted, and neither is the file it travels in.
 * @param {any} c
 * @param {{ learned: Record<string, { id: number }[]>, numbers: Set<number> }} ctx
 *   `numbers`: the issues and pull requests the look back was shown; a rule has to rest on those
 * @returns {string | null} what is wrong, or null
 */
export function changeError(c, { learned, numbers }) {
  if (!c || typeof c !== 'object') return 'not an object';
  if (!LEARNERS.includes(c.agent)) return `unknown agent ${String(c.agent)}`;
  if (!str(c.why)) return 'no reason';
  if (c.action === 'remove')
    return (learned[c.agent] ?? []).some((r) => r.id === c.id)
      ? null
      : `no rule L${String(c.id)} to remove`;
  if (c.action !== 'add') return `unknown action ${String(c.action)}`;
  if (!str(c.text)) return 'no text';
  if (c.text.length > MAX_RULE) return `longer than ${MAX_RULE} characters`;
  if (MARKUP.test(c.text)) return 'line breaks, links or markup in the text';
  if (LOOSENS.test(c.text)) return 'reads as taking a check away';
  if (
    !Array.isArray(c.from) ||
    !c.from.length ||
    !c.from.every((n) => Number.isInteger(n) && n > 0) ||
    // it may name more that it found in the history, such as a person's own pull request
    !c.from.some((n) => numbers.has(n))
  )
    return 'rests on no issue or pull request it was shown';
  if (c.case !== undefined) {
    if (!['triage', 'review', 'implement'].includes(c.case?.kind))
      return 'bad kind of case';
    if (!numbers.has(c.case.number)) return 'a case it was not shown';
    if (!str(c.case.expect)) return 'a case without what to expect';
  }
  return null;
}

/**
 * The file with the changes in its section; everything outside the section stays byte for byte.
 * @param {string} agent
 * @param {string} text the file now ('' when there is none yet)
 * @param {any[]} changes checked by changeError, all for this agent
 * @param {{ today: string, max: number }} o
 * @returns {{ text: string, left: { change: any, why: string }[] }} `left`: additions a full list had no room for
 */
export function applyLearned(agent, text, changes, { today, max }) {
  const gone = new Set(
    changes.filter((c) => c.action === 'remove').map((c) => c.id),
  );
  const before = parseLearned(text);
  const rules = before.filter((r) => !gone.has(r.id));
  let next = Math.max(0, ...before.map((r) => r.id)) + 1;
  const left = [];
  for (const c of changes.filter((x) => x.action === 'add')) {
    if (rules.length >= max) {
      left.push({ change: c, why: `${agent} already has ${max} rules` });
      continue;
    }
    rules.push({
      id: next++,
      added: today,
      from: [...new Set(c.from)],
      text: c.text.trim(),
    });
  }
  const block = [
    START,
    '',
    ...rules.map(
      (r) =>
        `- (L${r.id}, ${r.added}, ${r.from.map((n) => `#${n}`).join(', ')}) ${r.text}`,
    ),
    ...(rules.length ? [''] : []),
    END,
  ].join('\n');
  const from = text.indexOf(START);
  const to = text.indexOf(END);
  if (from >= 0 && to > from)
    return {
      text: text.slice(0, from) + block + text.slice(to + END.length),
      left,
    };
  const head = agent === 'repository' ? HEAD.repository : HEAD.agent;
  const above = text.trimEnd();
  return {
    text: `${above ? `${above}\n\n` : ''}${head}\n\n${block}\n`,
    left,
  };
}
