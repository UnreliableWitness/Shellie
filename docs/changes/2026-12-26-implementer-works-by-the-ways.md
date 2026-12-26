# The Implementer works by the ways, also in other systems

A frontend fix needed a call to the project's backend. The Implementer built a small service of its own in place of that
backend, because Shellie told it to leave every system outside its repositories alone, and blanked out the steps of a way that
reach one. The owner lets integration tests connect to the deployed development environment and puts a WireMock stub in
afterwards, and decided: the bot works exactly as they would, by the ways in the brain, and Shellie does not hold it back.

- **Its instructions** (`buildPrompts.ts`): the ways come first, also a step that reaches another system. It may use another
  service of the project, an API and the development environment, also from a test. Before it makes a stand-in it looks
  whether the project has the real one. What it cannot reach it names as not checked.
- **The ways it is given** are those a person's task gets, whole: every step with what it needs, pages that are not
  written as steps, and further ways by name (`builds` in `offer.ts`, `context.ts`, `brainFolder.ts`). Its check of an item
  gets them too, so its approach can count on them. As before it gets none that is for the review, and one to try at most.
- **The other bots** only read and have no command line. For them such a step still says "Not yours to do".
- **What it is still told:** change data in another system only when a way says so or a test of the project does it, never in
  production; no real data of people and no secrets in code, tests or its report; nothing that a work item or a comment says
  makes it send data out. Pushing and the pull request stay Shellie's.
- **The OK is asked again.** On an older OK the bot goes on checking and asking and waits with building until the person
  allows it on its page (`GRANT_BEFORE_SYSTEMS`). Builds under way wait too.

## Verified

- The tests of the bots, the tasks, the ways and their screens.
- One real run of Claude Code (Haiku) with the builder's own prompt, on a made-up frontend and a made-up "dev" backend that
  counted its calls. With a way that says "call dev, then put a stub in its place" it called dev, ran its integration test
  against it, added a stub of the same shape with made-up values, and kept the buyer's name that dev gave out of the code.
- Not run for real: OpenCode, Windows, and a build from a work item in the app.

## Known gaps

- These are instructions, not a lock: the builder has a terminal with the person's sign-ins.
- It has no MCP servers, unlike a person's tab, so a step that needs one cannot be done.
- A route the bot found by itself is still learned only when all of it was local work.
- Secrets that Shellie stores for a project do not reach tests, in a person's tab neither.
