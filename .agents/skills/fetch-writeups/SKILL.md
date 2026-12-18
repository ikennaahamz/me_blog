---
name: fetch-writeups
description: Fetch ready Markdown write-ups (posts and book notes) from the local Obsidian vault or a specified directory into src/content/, validate and build the Astro site, and stop for review before committing or pushing. Use when the user asks to fetch, import, sync, or publish write-ups from vault/ or another folder.
---

# Fetch Write-ups

Follow [docs/vault-workflow.md](../../../docs/vault-workflow.md) using the repository's zero-dependency importer (`scripts/import-vault.mjs`).

## Steps

1. Run a dry run first (invoke `node` directly so PowerShell 5.1 does not strip `--` before `npm` sees it):
   - Default vault: `node scripts/import-vault.mjs --dry-run`
   - Custom folder: `node scripts/import-vault.mjs --dir <path> --dry-run`
   - If `vault/` does not exist yet on a fresh clone, stop and tell the user to run `npm run vault:init` (or ask which directory to fetch from).
2. Review every warning and error reported by the dry run:
   - On errors (missing required metadata, invalid dates, unexpanded `{{...}}` tokens, missing/unsafe covers, slug collisions), stop and report them clearly — nothing is written on failure.
   - Surface warnings (Obsidian `[[wikilinks]]`/`![[embeds]]`, activity tags like `writing`/`learning`/`notes`/`essay`/`projects`, `publish: true` combined with `draft: true`).
   - Do not modify files inside `vault/` unless explicitly asked.
3. Run the real import (`npm run vault:import`, or `node scripts/import-vault.mjs --dir <path>` when given).
4. Verify the site:
   - `npm run build`
   - `npm test` (may set `SKIP_BUILD=1` after `npm run build`)
5. Inspect `git status` and `git diff` to confirm only the intended `src/content/` and `src/assets/books/` files changed (and nothing from `vault/` is staged).
6. **Stop before committing or running `git push`.** Report:
   - Imported posts/books and copied covers (`CREATE` / `UPDATE` / `UNCHANGED`)
   - Skipped count and any warnings
   - Build and test results
   - Ask for confirmation before committing and pushing to `main` (which deploys GitHub Pages).
