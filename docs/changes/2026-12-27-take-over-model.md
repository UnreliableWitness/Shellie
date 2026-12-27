# Taken over, a new OpenCode conversation has the bot's model

A person who takes a build over goes on in the bot's own conversation. When there is none yet, a new one opens. With
OpenCode that one started with the person's own default model, which can be a paid one. The owner chose the bot's model
(2026-12-27). It was a known gap of `2026-12-27-implementer-hand-back.md`.

- The model is kept with the tab (`TerminalDef.model`, as for a task that was started with a model), so it also holds
  when the terminal starts again before anything was said.
- The person can choose another model in the terminal at any time.

Checked with the automatic tests, not in the running app.

Known gaps:

- A repository whose own start command for OpenCode names a model keeps that one in a new conversation.
- With Claude Code a new conversation still starts with the person's own default model.
