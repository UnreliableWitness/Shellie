/** What an Implementer's run came to on one item. */
export type ImplementResult = {
  result: 'clear' | 'asked' | 'feature' | 'too-big' | 'gave-up';
  criteria: { text: string; from: string }[];
  repositories: string[];
  approach: string | null;
  questions: { question: string; why: string; otherwise: string }[];
  /** Which round of questions this was, 1 to 3; 0 when it asked nothing. */
  round: number;
  /** The question comment is on the item. */
  asked: boolean;
};
