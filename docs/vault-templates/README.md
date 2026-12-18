# Blog Writing Vault

This local Obsidian vault is ignored by git. Draft freely here; only ready write-ups imported into `src/content/posts/` and `src/content/books/` are tracked in the repository.

## Folders

- `inbox/` — raw sparks, quotes, and unfinished thoughts
- `drafts/essays/` — essays in progress
- `drafts/notes/` — working notes in progress
- `drafts/books/` — book notes in progress
- `ready/posts/` — essays and notes ready to import into the blog
- `ready/books/` — book entries ready to import into the blog
- `assets/books/` — local book cover images (at least 600×900 px) waiting for import
- `templates/` — Obsidian templates matching the Astro schemas

## Marking a write-up ready

A Markdown note is picked up by the importer when:

- It sets `publish: true` in frontmatter (anywhere in the vault), **or**
- It sits inside `ready/posts/` or `ready/books/` (unless `publish: false` or `draft: true`).

Notes with `draft: true` are never imported. If a note sets both `publish: true` and `draft: true`, the importer skips it with a warning.

## Frontmatter reminders

- **Posts** require `title`, `description`, `publishedAt` (`YYYY-MM-DD`), and `type` (`essay` or `note`). Optional: `updatedAt`, `tags` (subject tags like `attention`, `philosophy`, `social-media`, `tech` — avoid activity tags like `writing`, `learning`, `notes`, `essay`, `projects`).
- **Books** require `title`, `author`, and `authorSort` (`Surname, Given name`). Optional: `isbn`, `summary`, `cover`. Add body text to show the book on the shelf; leave the body empty to place it on the reading list.
- Avoid Obsidian `[[wikilinks]]` and `![[embeds]]` in finished prose — Astro does not convert them automatically.

## Fetching into the blog

Preview what would be imported:

```bash
node scripts/import-vault.mjs --dry-run
```

Import ready write-ups into `src/content/`:

```bash
npm run vault:import
```

Or point at a different directory:

```bash
node scripts/import-vault.mjs --dir /path/to/writeups
```

When asking an agent, say something like: "Fetch my ready write-ups from `vault` and prepare them for publishing." The agent will import, run `npm run build` and `npm test`, and stop for your review before committing or running `git push`.
