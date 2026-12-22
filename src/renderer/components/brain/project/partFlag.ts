export type Flag =
  | 'broken'
  | 'unsaved'
  | 'downloading'
  | 'missing'
  | 'questions'
  | 'left-out'
  | 'found'
  | null;

export type FlagFacts = {
  broken: boolean;
  unsaved: boolean;
  downloading: boolean;
  missing: boolean;
  questions: boolean;
  leftOut: boolean;
  found: boolean;
};

/** The one quiet flag a row shows: the first that applies. */
export function flagOf(p: FlagFacts): Flag {
  if (p.broken) return 'broken';
  if (p.unsaved) return 'unsaved';
  if (p.downloading) return 'downloading';
  if (p.missing) return 'missing';
  if (p.questions) return 'questions';
  if (p.leftOut) return 'left-out';
  if (p.found) return 'found';
  return null;
}

/** The flag in words; `questions` is a count, so it comes from `flagWords`. */
export const FLAG_WORDS: Record<Exclude<Flag, 'questions' | null>, string> = {
  broken: 'Needs fixing',
  unsaved: 'Not saved',
  downloading: 'Downloading',
  missing: 'Not downloaded',
  'left-out': 'Left out here',
  found: 'Found on this computer',
};

export function flagWords(flag: Exclude<Flag, null>, questions = 0): string {
  return flag === 'questions'
    ? `${questions} ${questions === 1 ? 'question' : 'questions'}`
    : FLAG_WORDS[flag];
}
