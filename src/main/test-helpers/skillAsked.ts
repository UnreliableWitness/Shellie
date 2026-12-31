/** The `/<skill> <argument>` that Claude Code was given as the text of the skill (`claudeSkillInput`). For tests only. */
export function skillAsked(input: string): string {
  const kind = /^Follow the `([a-z]+)` skill/.exec(input)?.[1];
  if (!kind) return input;
  const at = input.lastIndexOf('\n\nARGUMENTS: ');
  return at < 0 ? `/${kind}` : `/${kind} ${input.slice(at + 13)}`;
}
