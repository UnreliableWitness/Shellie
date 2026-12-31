export type Rules = Record<string, unknown>;

/** The rules of a run, by its inline config: those of the agent that it is. */
export const rulesIn = (content: string | undefined) => {
  const { agent, default_agent } = JSON.parse(content!) as {
    agent: Record<string, { permission: Rules }>;
    default_agent: string;
  };
  return agent[default_agent].permission as Record<
    string,
    string & Record<string, string>
  >;
};

/**
 * OpenCode 1.19.3's own matching: `*` matches anything (slashes too), `?` one character, the last matching rule wins.
 * Case counts, but not on Windows.
 */
const wildcard = (text: string, pattern: string, isWindows: boolean) =>
  new RegExp(
    `^${pattern
      .replace(/\\/g, '/')
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')}$`,
    isWindows ? 'si' : 's',
  ).test(text.replace(/\\/g, '/'));

/** What OpenCode does with `target` under a run's permission rules. */
export const decide = (
  rules: Rules,
  tool: string,
  target: string,
  isWindows = false,
) => {
  let action: unknown = 'ask';
  for (const [perm, v] of Object.entries(rules)) {
    if (!wildcard(tool, perm, isWindows)) continue;
    const patterns = typeof v === 'string' ? { '*': v } : (v as Rules);
    for (const [p, a] of Object.entries(patterns))
      if (wildcard(target, p, isWindows)) action = a;
  }
  return action;
};
