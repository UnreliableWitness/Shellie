# Confluence developer tools

`seed-test-space.mjs` is a developer tool for the owner's test site, not app code. It creates the space "Shellie Test" (key `SHELLIETEST`) with sample pages for the wiki reader: nesting, a folder, macros, tables, a picture, page links, two titles that make the same file name, a live doc, a page in the current editor's format, and a view-restricted page with a child. It skips titles that already exist, so it is safe to rerun, and touches no other space. It reads the API token from the macOS Keychain entry (account `shellie`, the given service) and never prints it.

```
node tools/confluence/seed-test-space.mjs <siteUrl> <email> <keychain-service>
```

`src/main/brain/confluence/realSite.test.ts` reads that space into a scratch brain and checks the copy. It only reads the site. Without these variables it is skipped; `SHELLIE_REAL_CONFLUENCE_OUT` is optional and names a folder that gets the copy.

```
SHELLIE_REAL_CONFLUENCE_SITE=<site>.atlassian.net \
SHELLIE_REAL_CONFLUENCE_EMAIL=<email> \
SHELLIE_REAL_CONFLUENCE_TOKEN="$(security find-generic-password -a shellie -s <keychain-service> -w)" \
npx vitest run src/main/brain/confluence/realSite.test.ts
```
