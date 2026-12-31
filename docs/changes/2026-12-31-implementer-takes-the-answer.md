# The Implementer takes "fix it anyway" as the answer

## What went wrong

The Implementer found an item already fixed and asked whether it could be closed. The owner answered "Fix it anyway
please". It read that, and then asked the same thing in other words.

Its instructions said to ask that question whenever an item looks fixed, also when it had been answered. What to do when
told to go ahead was written down only for an item that is too big.

## What changed

Only what the agent of the check is told (`src/main/bots/implement/prompts.ts`):

- Told to go ahead, it builds, and every question it asked is settled. It does what its question named for when nobody
  minds. When that was closing the item, it makes the smallest change that serves the item: a gap that is left, or a test
  that keeps it fixed. Its approach says what is left outside the code.
- It asks whether an item can be closed only when no comment says to do it anyway.
- A part that is a setting outside the code is no reason to leave the item to a person.

## Verified

- With a real agent, on a made-up copy of the item whose code is really fixed, after the answer "Fix it anyway please":

  | | Asked again | Left to a person | Goes on to build |
  | --- | --- | --- | --- |
  | Before (6 Haiku, 3 Sonnet) | 8 | 1 | 0 |
  | After (8 Haiku, 2 Sonnet) | 0 | 0 | 10 |

- After the change, one run each: "close it", "leave the code alone" and "I do not know" still leave the item to a person.
- A test of the prompt, seen to fail first.

## Known gaps

- Nothing in Shellie's own code stops a repeated question: whether two questions are the same is the model's to judge.
- Only the check was run for real, not a build of an item that needs nothing but a test.
