/**
 * How every comment Shellie writes for people reads, in every bot and feature (owner, 2026-12-25: "always eli18 and
 * short"). A prompt whose words end up in a comment, a question or a pull request has this line.
 */
export const COMMENT_WORDS =
  '- People who do not code read what you write. Explain it as to an 18-year-old who is new here: everyday words, short sentences, the point first. No code terms and no names of functions in a sentence: say what it does ("it loads the whole file at once", not "readFileSync buffers the body"). A place in the code goes only in a field that asks for one. Say each thing once, and leave out what the reader can do nothing with.';

/**
 * What a prompt asks for, in characters. Far under what a comment can hold (`REPORT_LIMITS` and its like): a text is cut
 * off there, and a model that is given that room fills it.
 */
export const SHORT = { summary: 200, line: 110, lines: 2 } as const;
