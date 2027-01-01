# The bots' tiles in the menu beside Start and in an item's row

The last place where a bot still had a line icon (`2027-01-01-looks.md`). The menu beside Start, the row of an item a bot works on, and the row of a task a bot has now show that bot's own tile (`StartedBotFace` in `src/renderer/components/bots/BotAvatar.tsx`).

The old icon also had the colour of how it goes. The tile keeps its own colours, so that is a ring around it: blue at work, amber when it waits for you, red when it could not, green when it is done. The words beside it say the same.
