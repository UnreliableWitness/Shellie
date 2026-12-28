// Which issues the agents open wait for the owner. An issue written from material that comes from outside the
// repository (app telemetry) is specified by triage and built only after the owner's agent:go.
import { parseStatus } from './state.mjs';

/** Written only from this repository: its merged code, its docs, and the test reports of main's own CI runs. */
const FROM_REPOSITORY = ['simplify', 'gardener'];

/** @param {string} source any source not judged to be the repository counts as outside, a new one too */
export const isFromOutside = (source) => !FROM_REPOSITORY.includes(source);

/**
 * The source is read from the label and from the hidden block in the issue's text. The script writes both
 * (planIssues in nightly-io.mjs), never the agent that wrote the finding, and one of them is enough to wait.
 * @param {{ user?: { login: string } | null, body?: string | null, labels?: { name: string }[] }} issue
 * @param {string | undefined} botLogin
 */
export function waitsForOwner(issue, botLogin) {
  const byBot = !!botLogin && issue.user?.login === botLogin;
  const sources = (issue.labels ?? [])
    .filter((l) => l.name.startsWith('source:'))
    .map((l) => l.name.slice('source:'.length));
  const block = byBot ? parseStatus(issue.body ?? '')?.source : null;
  if (block) sources.push(block);
  // reported by a person from inside the app: whether they are trusted decides, as for any issue of theirs
  return sources.some((s) => isFromOutside(s) && (s !== 'app' || byBot));
}

/**
 * The known issues a pass may read the titles of: one that writes from the repository gets no text that was
 * written from outside it.
 * @template {{ source: string }} T
 * @param {string} source
 * @param {T[]} known
 */
export const knownFor = (source, known) =>
  isFromOutside(source) ? known : known.filter((k) => !isFromOutside(k.source));
