import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { initVault } from "../scripts/init-vault.mjs";
import { importVault, parseFrontmatter, slugifyFilename } from "../scripts/import-vault.mjs";

function makeTempWorkspace(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "me-blog-vault-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const vaultDir = path.join(root, "vault");
  const postsDir = path.join(root, "src/content/posts");
  const booksDir = path.join(root, "src/content/books");
  const assetsBooksDir = path.join(root, "src/assets/books");
  return { root, vaultDir, postsDir, booksDir, assetsBooksDir };
}

function writeNote(baseDir, relPath, content) {
  const fullPath = path.join(baseDir, relPath);
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
  return fullPath;
}

test("initVault creates expected structure and preserves existing files on re-run", (t) => {
  const { vaultDir } = makeTempWorkspace(t);

  const first = initVault({ vaultDir });
  assert.ok(first.createdDirs.includes("ready/posts"));
  assert.ok(first.createdDirs.includes("ready/books"));
  assert.ok(first.createdDirs.includes("assets/books"));
  assert.ok(existsSync(path.join(vaultDir, ".obsidian/app.json")));
  assert.ok(existsSync(path.join(vaultDir, ".obsidian/templates.json")));
  assert.ok(existsSync(path.join(vaultDir, "templates/essay.md")));
  assert.ok(existsSync(path.join(vaultDir, "templates/note.md")));
  assert.ok(existsSync(path.join(vaultDir, "templates/book.md")));
  assert.ok(existsSync(path.join(vaultDir, "README.md")));

  const templatesConfigPath = path.join(vaultDir, ".obsidian/templates.json");
  writeFileSync(templatesConfigPath, '{"custom":true}\n', "utf8");

  const second = initVault({ vaultDir });
  assert.equal(second.createdDirs.length, 0);
  assert.equal(second.createdFiles.length, 0);
  assert.ok(second.skippedFiles.includes(".obsidian/templates.json"));
  assert.equal(readFileSync(templatesConfigPath, "utf8"), '{"custom":true}\n');
});

test("parseFrontmatter handles Obsidian YAML features and CRLF line endings", () => {
  const parsed = parseFrontmatter(
    "\uFEFF---\r\n" +
      'title: "Notes on #1: Attention"\r\n' +
      "description: Plain: with colon # inline comment\r\n" +
      "publishedAt: 2026-12-19\r\n" +
      "type: essay\r\n" +
      "tags:\r\n" +
      "  - attention # keep this\r\n" +
      '  - "Social-Media"\r\n' +
      "extra: [one, 'two''s', \"three, four\"]\r\n" +
      "publish: true\r\n" +
      "---\r\n\r\n" +
      "Body line\r\n",
  );

  assert.equal(parsed.hasFrontmatter, true);
  assert.deepEqual(parsed.data, {
    title: "Notes on #1: Attention",
    description: "Plain: with colon",
    publishedAt: "2026-12-19",
    type: "essay",
    tags: ["attention", "Social-Media"],
    extra: ["one", "two's", "three, four"],
    publish: true,
  });
  assert.equal(parsed.body, "\nBody line\n");
});

test("parseFrontmatter handles empty frontmatter and rejects malformed YAML", () => {
  const empty = parseFrontmatter("---\n---\nHello");
  assert.equal(empty.hasFrontmatter, true);
  assert.deepEqual(empty.data, {});
  assert.equal(empty.body, "Hello");

  assert.throws(() => parseFrontmatter("---\ntitle: Oops"), /Unclosed/);
  assert.throws(() => parseFrontmatter("---\ntitle: A\ntitle: B\n---"), /Duplicate/);
  assert.throws(() => parseFrontmatter("---\nmeta:\n  nested: true\n---"), /Nested mappings/);
});

test("slugifyFilename normalizes spaces, uppercase, and diacritics", () => {
  assert.equal(slugifyFilename("On Quiet Attention!.MD"), "on-quiet-attention");
  assert.equal(slugifyFilename("Brené Brown — Atlas.md"), "brene-brown-atlas");
});

test("importVault respects readiness rules and ignores obsidian, templates, and README", (t) => {
  const { vaultDir, postsDir, booksDir, assetsBooksDir } = makeTempWorkspace(t);
  initVault({ vaultDir });

  writeNote(vaultDir, ".obsidian/hidden.md", "---\npublish: true\n---\n");
  writeNote(vaultDir, ".trash/deleted.md", "---\npublish: true\n---\n");
  writeNote(vaultDir, "templates/extra.md", "---\npublish: true\n---\n");
  writeNote(
    vaultDir,
    "drafts/notes/still-draft.md",
    `---\ntitle: "Draft"\ndescription: "Not ready"\npublishedAt: 2026-12-19\ntype: note\npublish: false\n---\n`,
  );
  writeNote(
    vaultDir,
    "drafts/notes/flagged-ready.md",
    `---\ntitle: "Flagged Ready"\ndescription: "Published from drafts"\npublishedAt: 2026-12-19\ntype: note\ntags:\n  - Tech\n  - tech\n  - attention\npublish: true\n---\n\nHello world.\n`,
  );
  writeNote(
    vaultDir,
    "ready/posts/Ready Essay.md",
    `---\ntitle: "Ready Essay"\ndescription: "In ready folder"\npublishedAt: 2026-12-18\ntype: essay\ntags:\n  - philosophy\n---\n\nEssay body.\n`,
  );
  writeNote(
    vaultDir,
    "ready/posts/held-back.md",
    `---\ntitle: "Held Back"\ndescription: "Explicitly false"\npublishedAt: 2026-12-18\ntype: essay\npublish: false\n---\n`,
  );
  writeNote(
    vaultDir,
    "ready/posts/conflicted.md",
    `---\ntitle: "Conflicted"\ndescription: "Both flags"\npublishedAt: 2026-12-18\ntype: essay\npublish: true\ndraft: true\n---\n`,
  );
  writeNote(
    vaultDir,
    "inbox/messy-scratch.md",
    `---\nmeta:\n  from: web-clipper\n---\nUnready scratch note.\n`,
  );

  const result = importVault({ sourceDir: vaultDir, postsDir, booksDir, assetsBooksDir });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.imported.length, 2);
  assert.ok(result.warnings.some((w) => w.file === "ready/posts/conflicted.md"));
  assert.ok(result.warnings.some((w) => w.file === "inbox/messy-scratch.md"));

  const flagged = readFileSync(path.join(postsDir, "flagged-ready.md"), "utf8");
  assert.equal(
    flagged,
    `---\ntitle: "Flagged Ready"\ndescription: "Published from drafts"\npublishedAt: 2026-12-19\ntype: note\ntags:\n  - tech\n  - attention\ndraft: false\n---\n\nHello world.\n`,
  );

  const essay = readFileSync(path.join(postsDir, "ready-essay.md"), "utf8");
  assert.match(essay, /draft: false/);
  assert.doesNotMatch(essay, /^publish:/m);

  const second = importVault({ sourceDir: vaultDir, postsDir, booksDir, assetsBooksDir });
  assert.equal(second.ok, true);
  assert.ok(second.imported.every((item) => item.status === "unchanged"));
});

test("importVault imports books, copies local covers, preserves URLs, and handles reading-list entries", (t) => {
  const { vaultDir, postsDir, booksDir, assetsBooksDir } = makeTempWorkspace(t);
  initVault({ vaultDir });

  const coverBytes = Buffer.from("fake-jpg-bytes");
  const coverSource = path.join(vaultDir, "assets/books/my-book.jpg");
  writeFileSync(coverSource, coverBytes);

  writeNote(
    vaultDir,
    "ready/books/My Book.md",
    `---\ntitle: "My Book"\nauthor: "Jane Doe"\nauthorSort: "Doe, Jane"\nisbn: ""\nsummary: ""\ncover: "my-book.jpg"\n---\n`,
  );
  writeNote(
    vaultDir,
    "ready/books/Remote Book.md",
    `---\ntitle: "Remote Book"\nauthor: "John Smith"\nauthorSort: "Smith, John"\nsummary: "Worth keeping."\ncover: "https://example.com/cover.jpg"\n---\n\nA short book note.\n`,
  );

  mkdirSync(assetsBooksDir, { recursive: true });
  writeFileSync(path.join(assetsBooksDir, "existing-cover.png"), Buffer.from("png"));
  writeNote(
    vaultDir,
    "ready/books/Existing Cover.md",
    `---\ntitle: "Existing Cover"\nauthor: "Ada Lovelace"\nauthorSort: "Lovelace, Ada"\ncover: "../../assets/books/existing-cover.png"\n---\n`,
  );

  const result = importVault({ sourceDir: vaultDir, postsDir, booksDir, assetsBooksDir });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.imported.length, 3);
  assert.equal(result.assets.length, 1);

  const myBook = readFileSync(path.join(booksDir, "my-book.md"), "utf8");
  assert.equal(
    myBook,
    `---\ntitle: "My Book"\nauthor: "Jane Doe"\nauthorSort: "Doe, Jane"\ncover: "../../assets/books/my-book.jpg"\ndraft: false\n---\n`,
  );
  assert.deepEqual(readFileSync(path.join(assetsBooksDir, "my-book.jpg")), coverBytes);

  const remoteBook = readFileSync(path.join(booksDir, "remote-book.md"), "utf8");
  assert.match(remoteBook, /cover: "https:\/\/example\.com\/cover\.jpg"/);
  assert.match(remoteBook, /summary: "Worth keeping\."/);
  assert.match(remoteBook, /\n\nA short book note\.\n$/);
});

test("importVault warns on activity tags and Obsidian wikilinks outside code blocks", (t) => {
  const { vaultDir, postsDir, booksDir, assetsBooksDir } = makeTempWorkspace(t);
  initVault({ vaultDir });

  writeNote(
    vaultDir,
    "ready/posts/warnings-note.md",
    `---\ntitle: "Warnings"\ndescription: "Checks warnings"\npublishedAt: 2026-12-19\ntype: note\ntags:\n  - writing\n  - tech\n---\n\nSee [[Other Note]] and ![[image.png]].\n\n\`[[ignored-inline]]\`\n\n\`\`\`md\n[[ignored-fence]]\n\`\`\`\n`,
  );

  const result = importVault({ sourceDir: vaultDir, postsDir, booksDir, assetsBooksDir });
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.ok(result.warnings.some((w) => w.message.includes('Tag "writing"')));
  assert.ok(result.warnings.some((w) => w.message.includes("2 Obsidian wikilink/embed")));
});

test("importVault validates all files before writing anything (atomic failure)", (t) => {
  const { root, vaultDir, postsDir, booksDir, assetsBooksDir } = makeTempWorkspace(t);
  initVault({ vaultDir });
  writeFileSync(path.join(root, "outside.jpg"), "secret");

  writeNote(
    vaultDir,
    "ready/posts/valid-one.md",
    `---\ntitle: "Valid"\ndescription: "Should not be written"\npublishedAt: 2026-12-19\ntype: note\n---\n`,
  );
  writeNote(
    vaultDir,
    "ready/posts/bad-date.md",
    `---\ntitle: "{{title}}"\ndescription: "Oops"\npublishedAt: 2026-02-30\ntype: note\n---\n`,
  );
  writeNote(
    vaultDir,
    "ready/books/escape.md",
    `---\ntitle: "Escape"\nauthor: "A"\nauthorSort: "A"\ncover: "../../../outside.jpg"\n---\n`,
  );
  writeNote(
    vaultDir,
    "ready/posts/collide.md",
    `---\ntitle: "One"\ndescription: "First"\npublishedAt: 2026-12-19\ntype: note\n---\n`,
  );
  writeNote(
    vaultDir,
    "drafts/notes/Collide!.md",
    `---\ntitle: "Two"\ndescription: "Second"\npublishedAt: 2026-12-19\ntype: note\npublish: true\n---\n`,
  );

  const result = importVault({ sourceDir: vaultDir, postsDir, booksDir, assetsBooksDir });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.file === "ready/posts/bad-date.md"));
  assert.ok(result.errors.some((e) => e.file === "ready/books/escape.md"));
  assert.ok(result.errors.some((e) => e.message.includes("Slug collision")));
  assert.equal(existsSync(path.join(postsDir, "valid-one.md")), false);
});

test("importVault dryRun and CLI --dir do not write files", (t) => {
  const { root, postsDir, booksDir, assetsBooksDir } = makeTempWorkspace(t);
  const externalDir = path.join(root, "external-writeups");
  writeNote(
    externalDir,
    "ready/posts/from-outside.md",
    `---\ntitle: "Outside"\ndescription: "Fetched via --dir"\npublishedAt: 2026-12-19\ntype: note\n---\n\nText.\n`,
  );

  const result = importVault({
    sourceDir: externalDir,
    postsDir,
    booksDir,
    assetsBooksDir,
    dryRun: true,
  });
  assert.equal(result.ok, true);
  assert.equal(result.imported[0].status, "create");
  assert.equal(existsSync(path.join(postsDir, "from-outside.md")), false);

  const cli = spawnSync(process.execPath, ["scripts/import-vault.mjs", "--dir", externalDir, "--dry-run"], {
    encoding: "utf8",
  });
  assert.equal(cli.status, 0, `${cli.stdout}\n${cli.stderr}`);
  assert.match(cli.stdout, /\[CREATE\] ready\/posts\/from-outside\.md/);
});
