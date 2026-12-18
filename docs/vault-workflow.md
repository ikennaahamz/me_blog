# Obsidian Vault & Import Workflow

The blog uses a local-only Obsidian vault at `vault/` (gitignored) while keeping `src/content/posts/` and `src/content/books/` as the canonical tracked collections.

## First-time setup (or after a fresh clone)

```bash
npm run vault:init
```

This creates `vault/` with folders, minimal `.obsidian/` settings (`newFileFolderPath: "inbox"`, `attachmentFolderPath: "assets/books"`, Templates plugin pointed at `templates/`), a local `vault/README.md`, and templates copied from `docs/vault-templates/`. Re-running `npm run vault:init` never overwrites existing notes or Obsidian settings.

Open `vault/` as a vault in Obsidian (**Open folder as vault** → select `vault/`).

## Layout

```text
vault/
├── inbox/            # Raw sparks and notes
├── drafts/
│   ├── essays/       # Work-in-progress essays
│   ├── notes/        # Work-in-progress notes
│   └── books/        # Work-in-progress book notes
├── ready/
│   ├── posts/        # Essays & notes ready to import
│   └── books/        # Book entries ready to import
├── assets/books/     # Local cover images (>= 600×900 px)
└── templates/        # essay.md, note.md, book.md
```

## Readiness rules

`npm run vault:import` scans the source directory (default: `vault/`, ignoring dot-directories like `.obsidian/` and `.trash/`, `templates/`, and root `README.md`).

A `.md` file is imported when:

- `publish: true` is set in frontmatter (anywhere in the source directory), **or**
- it lives under `ready/posts/` or `ready/books/` and does not set `publish: false` or `draft: true`.

Notes with `draft: true` are never imported. Setting both `publish: true` and `draft: true` skips the note with a warning.

## Schema mapping & validation

- **Posts** (`src/content/posts/<slug>.md`): requires `title`, `description`, `publishedAt` (`YYYY-MM-DD` or ISO), and `type` (`essay` or `note`). Optional `updatedAt` and `tags` (lowercased and deduplicated). Warns on forbidden activity tags (`writing`, `learning`, `notes`, `essay`, `projects`).
- **Books** (`src/content/books/<slug>.md`): requires `title`, `author`, and `authorSort`. Optional `isbn`, `summary`, and `cover`. Local covers inside the vault (`.jpg`, `.jpeg`, `.png`, `.webp`) are copied to `src/assets/books/<slug>.<ext>` and rewritten to `"../../assets/books/<slug>.<ext>"`. Remote `https://` cover URLs are kept as-is.
- Blank optional fields (`updatedAt`, `isbn`, `summary`, `cover`) are omitted cleanly.
- `publish` and `collection` helper keys are stripped; emitted files always set `draft: false`.
- Unexpanded Obsidian template tokens (`{{title}}`, `{{date:...}}`), missing required fields, bad dates, missing/escaping covers, and slug collisions fail validation **before any file is written**.
- Obsidian `[[wikilinks]]` and `![[embeds]]` outside code emit warnings because Astro does not convert them automatically.

How collection is detected when a file is outside `ready/posts/` or `ready/books/`:

1. Explicit `collection: post` or `collection: book` in frontmatter
2. Nearest parent folder name (`books`/`book` vs `posts`/`post`/`essays`/`essay`/`notes`/`note`)
3. Frontmatter fields (`type: essay|note` → post; `author`/`authorSort` → book)

## Commands

```bash
# Import ready write-ups from vault/
npm run vault:import

# Preview changes without writing files (works in every shell, including PowerShell 5.1)
node scripts/import-vault.mjs --dry-run

# Import ready write-ups from another directory
node scripts/import-vault.mjs --dir /path/to/writeups
```

In Windows PowerShell 5.1, unquoted `--` is stripped before `npm` sees it, so prefer `node scripts/import-vault.mjs ...` when passing flags (or quote the separator as `npm run vault:import '--' --dry-run`).

## Agent publishing checklist

When asked to fetch write-ups from `vault/` or another directory and push to the blog:

1. Run `node scripts/import-vault.mjs --dry-run` (add `--dir <path>` if a different directory was given).
2. Fix or report any errors or warnings (missing fields, wikilinks, activity tags, missing covers). Do not silently edit draft prose inside `vault/`.
3. Run `npm run vault:import` (or `node scripts/import-vault.mjs --dir <path>`) to copy ready notes (and any book covers) into `src/content/` and `src/assets/books/`.
4. Run `npm run build` and `npm test` (with `SKIP_BUILD=1` if the build just succeeded).
5. Review `git status` and `git diff`.
6. **Stop before committing or running `git push`**, summarize imported files, warnings, and check results, and wait for confirmation to commit and push.
