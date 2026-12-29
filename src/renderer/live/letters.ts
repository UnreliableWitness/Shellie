/** Text for the graphics card: a row of 100 bytes a line, the high bit set on what an editor would colour. */
export const ROW = 100;

const WORDS =
  /\b(?:abstract|as|async|await|bool|boolean|break|case|catch|class|const|constructor|continue|def|default|do|else|enum|export|extends|false|finally|fn|for|foreach|from|func|function|if|implements|import|in|int|interface|internal|is|let|namespace|new|nil|None|not|null|number|of|out|override|package|private|protected|public|pub|readonly|record|return|sealed|self|static|string|struct|super|switch|this|throw|true|True|False|try|type|undefined|using|var|void|when|while|yield)\b|"[^"]*"|'[^']*'|`[^`]*`/g;
/** Letters the atlas does not have, by the nearest it has. */
const NEAR: Record<string, string> = {
  '…': '.',
  '→': '>',
  '–': '-',
  '—': '-',
  '’': "'",
  '‘': "'",
  '“': '"',
  '”': '"',
};

/** The rows of these lines, written into `to` from row `at` on. */
export function writeRows(
  to: Uint8Array,
  at: number,
  lines: readonly string[],
  isCode: boolean,
): void {
  lines.forEach((raw, i) => {
    const line = raw.replaceAll('\t', '    ').slice(0, ROW);
    const start = (at + i) * ROW;
    to.fill(0, start, start + ROW);
    for (let k = 0; k < line.length; k++) {
      const plain = line[k]!.normalize('NFD')[0]!;
      const code = (NEAR[plain] ?? plain).charCodeAt(0);
      to[start + k] = code < 32 || code > 126 ? 63 : code;
    }
    if (!isCode || /^\s*(?:\/\/|\/?\*|#\s|<!--)/.test(line)) return;
    for (const m of line.matchAll(WORDS))
      for (let k = m.index; k < m.index + m[0].length; k++)
        to[start + k]! |= 128;
  });
}
