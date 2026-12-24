# Ways as ideas, not orders (2026-12-24)

Follows [ways of working](2026-12-24-how-we-work-design.md), [ways as scenarios](2026-12-24-ways-as-scenarios-design.md) and [the signals](2026-12-24-ways-signals-design.md).

## Why

The owner, 2026-12-24: "I want the implementer not to be limited by ways but to give it good ideas. Are we sure this is the correct way we implemented this?" Asked what should change, they answered "Do all of it" to the four points below.

As built, every agent reads its ways under: "Walk the steps in order unless the person you work for says otherwise, and say which step you left out and why." A way earns its record only from work that followed its steps, a way that is given and not followed is told to the weekly look as a way whose `when` draws the wrong work, and release 3 was designed as "the Implementer works by the ways, with evidence per step". All of that makes a way a procedure. The owner wants a way to be the best idea the project has, which an agent may beat.

## Goals

- An agent that sees a better route takes it, and says so.
- A route that beat a way and ended well is what the loop learns from most.
- A person's own rule stays a rule.

Not a goal: changing what a way is, how it is proposed, or the look.

## Approaches

- **A. Only soften the words.** Smallest. The loop would still credit only followers, so over time the ways that are followed win, not the routes that work.
- **B. Two kinds, and the loop learns from another route (chosen).** Pinned ways are rules; all others are ideas; work that was given a way, went another way and ended well is counted and shown, and the look back proposes that route.
- **C. Drop "followed" altogether** and judge a way only by the outcome of work it was given to. Loses the evidence that a way was used at all; a way would be proven by work that ignored it.

## Design

1. **Two kinds in what an agent reads** (`src/main/brain/ways/offer.ts`).
   - **"Rules on this project"**: pinned ways. Words as today: walk the steps unless the person you work for says otherwise, and say which step you left out and why.
   - **"What worked here before"** (proven) and **"Worth trying"** (trying, costly): "Ideas from earlier work on this project, not orders. Use what helps. When you see a better route, take it, and say in a line what you did instead and why." Steps stay numbered; nothing says "in order".
   - A bot keeps the rule that a step reaching another system is not its to do, in both kinds.
2. **Another route counts** (`src/shared/ways.ts`). A looked-at use in which a way was given in full and not followed is work that **went another way**. No new field: `given` and the followed steps already say it. Per way, since it last changed: `otherWay: { n, good }`, how many such pieces of work ended, and how many ended good.
3. **The tab** shows it in place of "Given to n tasks, followed in none.": "Given to 6 tasks that went another way; 5 of them ended well." with an information tip. It is shown from 3 such tasks, whether or not the way was also followed elsewhere. It is a hint, never a state: a way does not become doubtful or costly by it.
4. **The look back learns from the other route.** The session job (Finish and a bot's build) is told, for the ways the work was given and did not follow: when the work took another route for the same situation and that route did the job, propose it, as a change to that way when it is a better version of it, else as a new way. It waits for a person's look as everything does. The weekly look is told the `otherWay` figures in words, and that a way most work walks around successfully is a candidate for a change to its steps, not only for a sharper `when`.
5. **An agent's own route can become a way.** Until now the look back took only "a route the person asked for or corrected the agent towards, never one the agent walked unasked", and learned nothing from a bot's session. Now the look back of any session, a bot's build included, may also propose a route the agent took unasked, marked as **the agent's own route**. Such a proposal is held on the computer and is not shown in the look until the work **ended good** (its pull request accepted); when the work ends otherwise, or its watch is let go, it is dropped. In the look it reads "The agent's own route, in work that was accepted." It enters the brain only when a person ticks it, as everything does. For a bot's session a step that reaches another system is never part of such a route.
6. **Release 3 of the Implementer is redrawn**, in the first design: the Implementer **starts from** the ways. The step "Understand" stays. It reports which ideas it used and where it went its own way and why. "Evidence per followed way" goes; evidence that the change works stays, whatever route it took. Pinned ways bind it as they bind any agent.

## Claude's calls, not yet the owner's

- A pinned way stays binding (the owner was asked and answered "Do all of it", which includes this point).
- "Went another way" is derived from given-and-not-followed; work that simply did not fit the way's situation counts too. Splitting those needs the model's judgement per session and a new field; left out.
- Shown from 3 such tasks.
- An agent's own route waits for a good end before it is shown; a person's asked-for route is shown at once, as before.
- A costly way is an idea under "Worth trying", as before.
