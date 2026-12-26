# Codex: a tab whose cost and hours are counted

Release A of `docs/superpowers/specs/2026-12-26-codex-design.md`; plan `docs/superpowers/plans/2026-12-26-codex-counted.md`.

## What a person sees

- **Codex** in New task, the + menu, Settings › Agents and terminals, and the setup check (install and sign-in).
- Its cost and hours wherever the other agents' are, and in the OpenAI budget.
- In the CSV files `Codex hours` (`codex_s` in the time file) is the last column. No column moved.
- On the Cost page, how many Codex sessions could **not** be counted, when there are any.

A Codex tab starts without the work item and the brain; Settings says so. That is release B.

## How it works

- `CodexSessionReader` (`src/main/budget/codexSessions.ts`) reads Codex's session files, for the budget and for the ledger, each with its own cursors. One request is one record, by OpenAI's id for it, so a session that Codex compresses, archives or forks never counts twice.
- The file says some things once and not per request: folder, provider, model, fast mode. The cursor keeps them, so a file read in parts is read right.
- Codex's `input_tokens` holds the cached and the written tokens too. They are taken out before pricing.
- A request belongs to the task in whose folder Codex ran while the task was open, as for OpenCode. Codex used outside Shellie's tabs counts too.
- Prices are OpenAI's list prices of 2026-12-26, with the higher ones above 272,000 input tokens, the fast-mode prices (double, for GPT-5.5 two and a half times), and half for `flex`. A flex request is kept as a model of its own (`gpt-6-sol-flex`), so its price shows in the price list; a flex request on a model that OpenAI has no flex price for shows as not priced. A ChatGPT plan is priced the same way (owner's decision).
- Codex can have a model check an approval. That use is written in the asking session's file and counts there.
- `AgentStateTimer` measures the hours from what Codex says itself (`working`, waiting, done). Waiting for a person and a sleeping computer do not count.
- Shellie writes nothing in the person's Codex folder.

## Verified

With a real ChatGPT plan on macOS (Codex 0.180.0, GPT-6.3 Astra), in a test copy of Shellie: a Codex tab in a task, two requests. The tokens are the ones Codex wrote, the price is the list price to the cent, the 28 seconds are the 28 Codex says it worked (the wait at its trust question is not in them), all on the right task. Fast mode came out at double.

Tests, each seen to fail first. The reader was also run on the files that a real Codex 0.180.0 wrote on macOS, with a stand-in for the model.

## Known gaps

- Not tried by hand on Windows, nor with an API key.
- A task whose project is not connected shows no Codex cost on itself: there is no customer to put it on. OpenCode does the same.
- A Codex from before 0.153 cannot be counted; the Cost page says so.
- Work done while Shellie is closed has its cost, but no hours. OpenCode has the same gap.
- A `CODEX_HOME` set only in a shell's profile is not seen by an app started from the Dock.
- A fork made with a Codex from before 0.153 is not in the number of sessions that could not be counted.
- `codex` typed in a shell tab has its cost, but no hours.
- The first read takes in all earlier Codex use on this computer, also in months that were already invoiced. OpenCode did the same.
- GPT-5.6 Luna gets its higher price above 200,000 input tokens, as at Copilot; OpenAI starts at 272,000.
- GPT-5.6 Sol costs more at OpenAI than through Copilot, and is priced at Copilot's price. Codex took it out of its list on 2026-12-02.
- Written cache tokens are priced as 30-minute writes; Codex does not say which kind they were.
- Codex without a sign-in but with a key in the environment shows as signed out in the setup check.
- The company's cost server must accept `codex` as a tool. After three refusals and nothing accepted, Shellie sends no more Codex records until the next launch, and Settings › Cost server says so. They stay on this computer; the other agents' records go on.
