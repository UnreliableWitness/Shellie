import {
  activityText,
  type BrainActivityEntry,
} from '../../../../shared/brainShare';
import { plural } from '../../../../shared/text';

/** "4 pages", or "pages" when the entry names none. */
const pagesOf = (e: BrainActivityEntry, none = 'pages') => {
  const n = e.pages.length + e.morePages;
  return n > 0 ? plural(n, 'page') : none;
};

/**
 * What an entry says after the person's name, in the words of the brain's screens: repair, question, what it keeps
 * track of. Home's last changes and the whole history both say it this way, so an entry never reads two ways.
 */
export function homeActivityText(e: BrainActivityEntry): string {
  switch (e.kind) {
    case 'captured': {
      const n = e.pages.length + e.morePages;
      const what = e.subject ?? 'a document';
      return n > 0
        ? `read ${what} and updated ${plural(n, 'page')}`
        : `read ${what}`;
    }
    case 'fixed':
      return e.pages.length + e.morePages > 0
        ? `repaired small mistakes on ${pagesOf(e)}`
        : 'repaired small mistakes';
    case 'tookback':
      return 'took a repair back';
    case 'tidied':
      // A refresh of the team's wiki and a check both make this entry.
      return `brought ${pagesOf(e)} up to date`;
    case 'digest':
      return 'wrote the weekly summary';
    case 'settled':
      return 'answered a question';
    case 'answered':
      return 'brought an answer to a question';
    case 'scrubbed':
      return 'removed a secret from everything';
    case 'ontologyProposed':
      return 'suggested what to keep track of';
    case 'ontologyAccepted':
      return 'chose what to keep track of';
    case 'ontologyEdited':
      return 'changed what it keeps track of';
    case 'ontologyDismissed':
      return 'said no to what was suggested to keep track of';
    case 'ontologyAskedAgain':
      return 'asked for another suggestion of what to keep track of';
    case 'ontologyTagged':
      return `marked ${e.subject ?? 'pages'} by kind`;
    case 'ontologyTakenBack':
      return 'took back what it keeps track of';
    default:
      return activityText(e);
  }
}
