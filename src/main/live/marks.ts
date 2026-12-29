import { LINE_KIND } from '../../shared/liveView';

const IMPORT = /^(?:using|import|from|#include|require|package)\b/;
const HEAD =
  /^(?:(?:export|public|private|protected|internal|abstract|static|async|default|pub)\s+)*(?:function|class|interface|type|enum|struct|record|namespace|const|def|func|fn|describe|module|trait|impl)\b|^#{1,6}\s/;

/** The lines of a text: no line end of Windows, no empty one after the last. */
export function linesOf(text: string): string[] {
  const all = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (all.at(-1) === '') all.pop();
  return all;
}

/**
 * Per line four bytes: how far it is indented, how long it is, what it is, and a sum of its text, to
 * see that it changed. A tab counts for four.
 */
export function lineMarks(lines: readonly string[]): Uint8Array {
  const out = new Uint8Array(lines.length * 4);
  let inComment = false;
  lines.forEach((raw, i) => {
    const line = raw.includes('\t') ? raw.replaceAll('\t', '    ') : raw;
    const text = line.trim();
    const indent = Math.min(99, line.length - line.trimStart().length);
    const starts = text.startsWith('/*') || text.startsWith('<!--');
    let kind: number = LINE_KIND.plain;
    if (
      inComment ||
      starts ||
      text.startsWith('//') ||
      (text.startsWith('#') && /^#(?:\s|$)/.test(text) && indent > 0)
    )
      kind = LINE_KIND.comment;
    else if (IMPORT.test(text)) kind = LINE_KIND.import;
    else if (HEAD.test(text)) kind = LINE_KIND.head;
    if (starts) inComment = true;
    if (text.includes('*/') || text.includes('-->')) inComment = false;
    out[i * 4] = indent;
    out[i * 4 + 1] =
      text === ''
        ? 0
        : Math.max(1, Math.min(100, indent + text.length) - indent);
    out[i * 4 + 2] = kind;
    let sum = 0;
    for (let k = 0; k < text.length; k++)
      sum = (sum * 31 + text.charCodeAt(k)) | 0;
    out[i * 4 + 3] = sum ^ (sum >> 8) ^ (sum >> 16);
  });
  return out;
}
