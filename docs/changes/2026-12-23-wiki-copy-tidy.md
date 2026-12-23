# Wiki refresh: tidied after the split

A cleanup of `src/main/brain/mirror.ts` (the Azure DevOps reader) and `src/main/brain/wikiCopy.ts` (the writer) after
[the split](2026-12-23-wiki-refresh-split.md). What a refresh writes, commits and warns about is unchanged.

- The warning about attachments the agent cannot view is made by the writer, from the reader's `unviewable`, so the
  Confluence reader gets it without repeating the text. It still comes before the reader's own warnings.
- The writer alone checks that a picture name stays inside the folder, before it asks the reader for the picture.
- Azure DevOps' own `.attachments` folder and ours are two constants: they only happen to have the same name.
- Pages are read three at a time (`PAGE_READS`) instead of one by one, in the wiki checkout and in the copy. Writing
  stays one by one: two pages can end up with the same file name, and then the order decides.
- Existing helpers replace local ones: `absPath`, `mapLimit`, `MIRROR_SOURCE`, and `pathExists` and `scaffoldCopy` in the
  writer's tests.

**Left for later:** a refresh that finds no new wiki commit still reads and hashes every page.
