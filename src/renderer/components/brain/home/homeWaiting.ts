import type { BrainConflictRow } from '../../../../shared/brain';
import { plural } from '../../../../shared/text';

/** One line of what waits for the person, and where it is answered. */
export type HomeWait = {
  id:
    | 'conflicts'
    | 'keeper'
    | 'ontology'
    | 'links'
    | 'ways'
    | 'files'
    | 'limit';
  text: string;
  detail: string;
  action: 'settle' | 'bots' | 'ontology' | 'links' | 'ways' | 'add';
  /** How many questions it holds; 0 for what is only told. */
  questions: number;
};

/** What waits, in the order it is shown; what has nothing to say is left out. */
export function homeWaiting({
  conflicts,
  proposals,
  asked = 0,
  ontology,
  links = 0,
  ways = 0,
  files,
  limit,
}: {
  conflicts: BrainConflictRow[];
  /** Changes the Brain keeper suggests. */
  proposals: number;
  /** Questions the Brain keeper asks. */
  asked?: number;
  /** Whether an ontology proposal waits. */
  ontology: boolean;
  /** Questions about which part a page belongs with (a page may have one per part). */
  links?: number;
  /** Ways of working that wait for a look. */
  ways?: number;
  /** Files no job has read or is reading. */
  files: number;
  /** Whether today's limit stopped the queue. */
  limit: boolean;
}): HomeWait[] {
  const rows: HomeWait[] = [];
  if (conflicts.length > 0)
    rows.push({
      id: 'conflicts',
      text:
        conflicts.length === 1
          ? 'Two of your documents disagree'
          : `${conflicts.length} places where your documents disagree`,
      detail:
        (conflicts.length === 1 && conflicts[0].conflict?.question) ||
        'Say which one is right',
      action: 'settle',
      questions: conflicts.length,
    });
  const keeper = proposals + asked;
  if (keeper > 0)
    rows.push({
      id: 'keeper',
      text:
        asked === 0
          ? `${plural(proposals, 'change')} suggested after finished work`
          : proposals === 0
            ? `${plural(asked, 'question')} about finished work`
            : `${plural(proposals, 'change')} suggested and ${plural(asked, 'question')} asked after finished work`,
      detail:
        asked === 0
          ? `Say yes or no to ${proposals === 1 ? 'it' : 'each'}`
          : `Answer ${keeper === 1 ? 'it' : 'each'}`,
      action: 'bots',
      questions: keeper,
    });
  if (ontology)
    rows.push({
      id: 'ontology',
      text: 'Shellie suggests what to keep track of',
      detail: 'Say what fits your project',
      action: 'ontology',
      questions: 1,
    });
  if (links > 0)
    rows.push({
      id: 'links',
      text: `${plural(links, 'question')} about which part a page belongs with`,
      detail: 'Shellie was not sure',
      action: 'links',
      questions: links,
    });
  if (ways > 0)
    rows.push({
      id: 'ways',
      text: `${plural(ways, 'way')} of working to look at`,
      detail: `Say whether ${ways === 1 ? 'it is' : 'they are'} worth keeping`,
      action: 'ways',
      questions: ways,
    });
  if (files > 0)
    rows.push({
      id: 'files',
      text: `${plural(files, 'file')} ${files === 1 ? 'is' : 'are'} not read yet`,
      detail: `Have ${files === 1 ? 'it' : 'them'} read into pages`,
      action: 'add',
      questions: 0,
    });
  if (limit)
    rows.push({
      id: 'limit',
      text: "Today's limit is reached. Shellie goes on tomorrow.",
      detail: 'You can also let it go on now',
      action: 'add',
      questions: 0,
    });
  return rows;
}

export const questionCount = (rows: HomeWait[]): number =>
  rows.reduce((n, r) => n + r.questions, 0);

/** The questions Home's list holds, for the Home tab: what only tells (files, the limit) is no question. */
export const homeQuestions = ({
  conflicts,
  proposals,
  asked,
  ontology,
  links = 0,
  ways = 0,
}: {
  conflicts: BrainConflictRow[];
  proposals: number;
  asked?: number;
  ontology: boolean;
  /** Questions about which part a page belongs with. */
  links?: number;
  ways?: number;
}): number =>
  questionCount(
    homeWaiting({
      conflicts,
      proposals,
      asked,
      ontology,
      links,
      ways,
      files: 0,
      limit: false,
    }),
  );
