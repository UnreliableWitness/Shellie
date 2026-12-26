# Ways of working go in by themselves

Status: draft, waits for the owner's yes.

## Why

The owner went through about 70 proposals and left 3 out: "I found it quite a chore". A yes that is given 96% of the
time decides little. An accepted way is an idea an agent may beat, and how the work ends judges it already: proven after
three good ends, given to nobody after three bad ones in a row.

**Goal:** no question about a way unless a person's answer changes something. **Not a goal:** a second AI that judges
proposals. **It fails when** the brain fills with near-copies, or a way appears and nobody can see where it came from.

## Approaches

1. **Accept by itself, let results decide, Take back (chosen by Claude, for the owner to confirm).** No extra AI call.
2. An "Accept all" button: quick, but the pile comes back.
3. An AI that judges each proposal: costs tokens to guess what the results show for free.

## What happens to each proposal

| Proposal | What Shellie does |
|---|---|
| Seen again; the moment of a way | Accepts it |
| A new way | Accepts it, "being tried" |
| Two ways that say the same; sharper words | Does it |
| Anything that changes a pinned way or one with a person's words | Asks |
| A way with a step that reaches another system | Asks |
| Making a way a rule | Only a person does this, as today |

- **When:** after each look back and each weekly look, and once for what waits now. It uses the accept step that the
  button uses (`training.ts`), so every check there holds.
- **Compacting:** once several new ways went in, the weekly look runs right after instead of waiting for its week. It
  counts toward the brain's daily limit like any other look.
- **Take back:** the Dreams tab has one line, "This week Shellie added 9 ways and merged 4", which opens the list. Each has
  Take back. What is taken back is not proposed again, as with what a person leaves out today.
- **Shared brain:** colleagues' agents get what goes in. There a new way waits on this computer until the work it came
  from was accepted without a change asked, or it was seen in two tasks. It asks nothing while it waits.
- **The switch:** "Accept ways by itself", in the brain's "What runs by itself", on at first. Off is today's look.
- **Needs you** counts only what is asked.

## Left out on purpose

- **Retiring ways that nobody follows.** The owner ruled that "not followed" is never a mark against a way. A way that
  ends badly is given to nobody already.
- **Lessons and repository rules.** Lessons become the brain's knowledge and nothing measures them afterwards, so they keep
  waiting for a yes. Rules stay a pull request.

## To check before it ships

- On made-up brains: a pile of 70 with near-copies ends without them, and no way with a person's words changed.
- Take back after an accept, a change and a merge gives the pages as they were.
- Two computers on one shared brain do not add the same way twice.
