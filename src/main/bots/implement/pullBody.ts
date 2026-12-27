import { withoutCopied } from '../look/keptOut';
import { BUILD_LIMITS, steersOf, type Build } from '../../../shared/botBuild';
import { plain } from '../../../shared/botComment';
import { clipWords } from '../../../shared/text';
import { PR_DESCRIPTION_MAX } from '../../services/azureRepos';

/**
 * What Shellie puts above it: the item's name and address, and the task's other pull requests. The text is kept this
 * much shorter, so that its end is never cut off there.
 */
const ABOVE = 900;
const MAX = PR_DESCRIPTION_MAX - ABOVE;
/** The last line of a pull request the bot made. */
export const MADE_BY = 'Made by the Implementer, by Shellie.';
const BY_ITSELF = 'It opened this by itself: nobody looked at it before.';
const PART = 260;
const STEERED = 'Steered by a person: ';
const SUMMARY = 700;
const LINES = 5;
/** What was run is shorter than what it showed. */
const RAN = 120;

/** A list of at most `LINES`, and how many more there are. */
const listed = (xs: string[]): string[] => [
  ...xs.slice(0, LINES).map((x) => `- ${x}`),
  ...(xs.length > LINES ? [`- …and ${xs.length - LINES} more`] : []),
];

/**
 * The "what changed and why" of a build's pull requests. What the agents wrote goes in as plain text only. The
 * criteria get their room first; of what does not fit then, the least important part is left out whole.
 */
export function pullBody(
  b: Pick<Build, 'criteria' | 'rounds' | 'byItself' | 'looked' | 'steers'>,
  o: {
    /** Somebody changed the branch after the last check. */
    changedSince?: boolean;
  } = {},
): string {
  const last = b.rounds.at(-1);
  const report = last?.report?.result === 'done' ? last.report : null;
  const review = last?.review ?? null;

  const each = Math.min(
    PART,
    Math.floor((MAX * 0.6) / Math.max(1, b.criteria.length) / 3),
  );
  const criteria = b.criteria.map((c, i) => {
    const proof = report?.criteria.find((x) => x.criterion === i + 1)?.proof;
    const seen = review?.criteria.find((x) => x.criterion === i + 1)?.says;
    return [
      `- **${plain(c.text, each)}**`,
      ...(proof ? [`  Checked: ${plain(proof, each)}`] : []),
      ...(seen ? [`  Review: ${plain(seen, each)}`] : []),
    ].join('\n');
  });

  const tests = (last?.checks ?? [])
    .filter((c) => c.what === 'tests')
    .map((c) => `${plain(c.repo, 80)}: ${plain(c.says, PART)}`);
  const notes = (review?.findings ?? [])
    .filter((f) => f.kind === 'note')
    .map(
      (f) =>
        `${f.file ? `${plain(f.file, 120)}${f.line ? ` line ${f.line}` : ''}: ` : ''}${plain(f.says, PART)}`,
    );
  const evidence = (report?.evidence ?? []).map(
    (e) => `${plain(e.ran, RAN)}: ${plain(e.saw, PART)}`,
  );
  // What a person wrote as they handed it back is for the bot: it never goes on a pull request.
  const direction = steersOf(b).findLast((s) => s.direction)?.direction;
  const unchecked = (report?.unchecked ?? []).map((u) => plain(u, PART));

  /** In the order they are read; `keep` is the order in which they get room. */
  const parts = [
    {
      keep: 3,
      text: report?.summary ? plain(report.summary, SUMMARY) : '',
    },
    {
      keep: 2,
      text: direction
        ? // One line: a line break of theirs could begin a heading or a list. As text only it can be longer than it was.
          `${STEERED}${clipWords(plain(direction, Infinity), BUILD_LIMITS.direction)}`
        : '',
    },
    { keep: 1, text: `## Done means\n${criteria.join('\n')}` },
    {
      keep: 0,
      text: o.changedSince
        ? 'The branch was changed after the last check and review, so what stands here may not hold for all of it.'
        : '',
    },
    {
      keep: 5,
      text: evidence.length
        ? `## What was run and seen\n${listed(evidence).join('\n')}`
        : '',
    },
    {
      keep: 4,
      text: unchecked.length
        ? `## Not checked\n${listed(unchecked).join('\n')}`
        : '',
    },
    {
      keep: 6,
      text: tests.length ? `## Tests\n${listed(tests).join('\n')}` : '',
    },
    {
      keep: 7,
      text: notes.length
        ? `## Notes of the review\n${listed(notes).join('\n')}`
        : '',
    },
  ].filter((p) => p.text !== '');
  const signed = b.byItself ? `${BY_ITSELF} ${MADE_BY}` : MADE_BY;
  let left = MAX - signed.length;
  const kept = new Set(
    parts
      .toSorted((x, y) => x.keep - y.keep)
      .filter((p) => {
        const fits = p.text.length + 2 <= left;
        if (fits) left -= p.text.length + 2;
        return fits;
      }),
  );
  const body = parts.filter((p) => kept.has(p)).map((p) => p.text);
  return withoutCopied([...body, signed].join('\n\n'), b.looked?.found);
}
