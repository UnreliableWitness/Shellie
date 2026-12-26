# A bot's own route may read from another system

Follow-up 2 of `docs/superpowers/specs/2026-12-26-ways-by-moment-design.md`.

The Implementer may do what a person does here, also in other systems (#702). But a route it found by itself was learned
only when all of it stayed in the repositories. "Ask dev first, then write a stub of that shape" was lost each time.

- **What is learned now** (skills 31, `outsideReads.ts`): a route that also **reads** from another system: a plain `curl`
  of one address, `gh`, `az` or `kubectl` that shows or lists, an address that was fetched, or a connected tool whose name
  says that it only reads. Such a step is always marked as one that reaches another system.
- **Never:** a command that changes something elsewhere, holds a sign-in, or names a secret; nor one that is not known. One
  such step and the whole route is left out, as before.
- **Nothing real of what was read:** a number, an id, a mail address or a value asked for refuses the route. It says
  `/orders/{id}`.
- A step may also rest on a file that was written or changed (the stub), when a command ran in the route too.
- **A person decides**, as before: only after the pull request was merged without a change asked. The Dreams tab says that
  the route reads from another system.

## What was measured

The real skill (Haiku) on made-up sessions of a bot. One that asked dev and then wrote a stub: 3 of 3 runs gave the whole
route, with `{id}` for the real number and no customer. One that looked in the logs with a connected tool: 2 of 2. One that
cancelled an order in the other system: nothing, twice.

## Known gaps

- A `curl` with a sign-in, also one from a variable, is not learned.
- A name of a customer in plain words is not recognised by Shellie. The skill says to leave it out, and the person looks.
- Connected tools with a name that does not say that they read are not learned.
