# One read of a finished task: something to know and ways of working

Step 4 of `docs/superpowers/plans/2026-12-25-one-story.md`, after `2026-12-25-dreams-in-the-brain.md`. Spec:
`docs/superpowers/specs/2026-12-25-one-dreaming-loop-design.md`; the owner chose the one read over a lessons job of its
own.

## What changed

- **Finish has one tick, "Dream about this task"**, on by default and remembered per project. It takes the place of
  "Save what this task taught into the brain" and "Learn from how I worked". "Capture task.md" stays.
- **One job reads the task's sessions once** and gives both: the `ways` job asks for `lessons` too when the brain's
  skills know them (version 28).
- **What a task taught waits for a yes** on the brain's Dreams tab, under "Something to know": what to remember, what
  happened, the cause and the fix. A person keeps it, changes its words first, or leaves it out. It counts in the tab's
  badge and in "Needs you".
- **A yes writes `wiki/lesson-<day>-<topic>.md`** in a commit of its own (`Brain: lesson kept`, "kept something a task
  taught" in History). The page says which task it came from and, when it is about one, its repository.
- **Nothing of a session goes into the brain's `sources/` any more.** The digest that `/lessons` read was sent to
  colleagues with a shared brain. Digests that are there stay; a `lessons` job already in the queue still runs.

## How it works

- `src/main/brain/lessons/`: `lessonsAnswer.ts` checks each lesson (it names a line it was given, repeats no eight
  words in a row a person typed, is not what the brain has or a person left out, by title), `LessonStore.ts` keeps what
  waits in `lessons.json` in the data folder, `lessonPages.ts` writes the page under the brain's lock.
- An answer that holds something like a secret is refused whole, as for ways; so are changed words that hold one.
- At most five per task. The training and bots' work are not asked for lessons.
- A session with fewer than three typed messages is read for lessons alone: too little shows how somebody works.

## Verified

Measured with Claude Sonnet on made-up sessions with facts planted in them (`src/main/brain/ways/realRead.test.ts`,
never part of the suite, on the subscription), each case twice:

| | facts found | ways found | cost | time |
|---|---|---|---|---|
| the two jobs | 14 of 14 | 7 | $1.30 | 259 s |
| the one read | 14 of 14 | 7 | $0.37 | 78 s |

After sessions with little typing were let in, and such a session added: 16 of 16 in ten runs. No guess that proved
wrong was taught. For a session that taught nothing, one run in two offered a weak lesson.

The Dreams tab was seen with test data in a browser, dark and light.

## Known gaps

- Four small made-up sessions say little about long real ones, and OpenCode's models were not measured.
- What says the same in other words is left to the agent, which is given the titles; code compares titles only.
- A brain with skills 23 to 27 gets ways of working only, until its skills are updated; Finish says so. Below 23 there
  is no tick.
- Rules for a repository still come from the dream per repository, with its own agent and limit.
