/**
 * Text a person must be able to judge as it is (a command from the project): every character that cannot be seen, or
 * that changes how the text around it reads, is shown by its number.
 */

/**
 * Control and format characters (bidi overrides, zero-width marks), separators that are not a plain space, characters
 * drawn as nothing, private and unassigned ones, and halves of a pair. Not the line break: that is shown as one.
 */
const HIDDEN =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Zs}\p{Default_Ignorable_Code_Point}\p{Co}\p{Cn}\p{Cs}\u2800]/u;

const isHidden = (c: string) => c !== ' ' && c !== '\n' && HIDDEN.test(c);

const numberOf = (c: string) =>
  `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`;

export type VisiblePart = { text: string; mark: boolean };

/** `text` in parts: as written, or (`mark`) what Shellie shows for a hidden character and at the end of a line. */
export function visibleParts(text: string): VisiblePart[] {
  const out: VisiblePart[] = [];
  let plain = '';
  const flush = () => {
    if (plain) out.push({ text: plain, mark: false });
    plain = '';
  };
  for (const c of text) {
    if (c === '\n') {
      flush();
      out.push({ text: '↵', mark: true });
      plain = '\n';
    } else if (isHidden(c)) {
      flush();
      out.push({ text: numberOf(c), mark: true });
    } else plain += c;
  }
  flush();
  return out;
}

/** `text` on one line, for a sentence: hidden characters by their number, a line break as its mark. */
export const visibleText = (text: string): string =>
  visibleParts(text)
    .map((p) => p.text)
    .join('')
    .replace(/\n/g, '');

/** Whether the text holds a character a person cannot see. */
export const hasHidden = (text: string): boolean => [...text].some(isHidden);
