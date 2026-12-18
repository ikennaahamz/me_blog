import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test, { before } from "node:test";
import ts from "typescript";

async function loadTs(filePath) {
  const source = readFileSync(filePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
}

let search;
let indexItems;
let homeHtml;
let booksHtml;
let readingListHtml;

before(async () => {
  search = await loadTs("src/lib/search.ts");

  if (process.env.SKIP_BUILD !== "1" && !existsSync("dist/search-index.json")) {
    const result = spawnSync("npm run build", {
      cwd: process.cwd(),
      encoding: "utf8",
      shell: true,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  }

  indexItems = JSON.parse(readFileSync("dist/search-index.json", "utf8"));
  homeHtml = readFileSync("dist/index.html", "utf8");
  booksHtml = readFileSync("dist/books/index.html", "utf8");
  readingListHtml = readFileSync("dist/books/reading-list/index.html", "utf8");
});

test("stripMarkdown removes formatting while preserving readable text", () => {
  const cleaned = search.stripMarkdown(`---
title: "Ignored"
---

## Heading One

Read *this* [essay](https://example.com) and \`code\` now.

> Quoted line
- Bullet item
`);

  assert.equal(cleaned, "Heading One Read this essay and code now. Quoted line Bullet item");
});

test("searchItems ranks title matches above body matches and enforces AND tokens", () => {
  const sample = [
    {
      id: "body-match",
      kind: "post",
      title: "Unrelated Piece",
      url: "/writing/unrelated/",
      meta: "Essay",
      excerpt: "Something else entirely.",
      body: "A brief mention of attention and quiet reading habits.",
    },
    {
      id: "title-match",
      kind: "post",
      title: "Attention Is Fragile",
      url: "/writing/attention/",
      meta: "Note",
      excerpt: "Notes on focus.",
      tags: ["attention"],
      body: "How interruptions shape reading.",
    },
    {
      id: "topic-match",
      kind: "topic",
      title: "attention",
      url: "/topics/attention/",
      meta: "Topic · 2 entries",
      excerpt: "",
      tags: ["attention"],
    },
  ];

  const single = search.searchItems(sample, "attention");
  assert.equal(single.length, 3);
  assert.equal(single[0].item.id, "topic-match");
  assert.equal(single[1].item.id, "title-match");
  assert.equal(single[2].item.id, "body-match");
  assert.match(single[2].snippet, /attention and quiet reading/i);

  const narrowed = search.searchItems(sample, "attention quiet");
  assert.equal(narrowed.length, 1);
  assert.equal(narrowed[0].item.id, "body-match");
});

test("highlightSegments splits case- and diacritic-insensitive matches safely", () => {
  const segments = search.highlightSegments("Thinking in Systems", ["systems", "think"]);
  assert.deepEqual(segments, [
    { text: "Think", match: true },
    { text: "ing in ", match: false },
    { text: "Systems", match: true },
  ]);

  const accented = search.highlightSegments("Brené Brown · Book note", ["brene"]);
  assert.deepEqual(accented, [
    { text: "Brené", match: true },
    { text: " Brown · Book note", match: false },
  ]);
});

test("build emits a search index covering posts, books, and topics without ISBNs", () => {
  const posts = indexItems.filter((item) => item.kind === "post");
  const books = indexItems.filter((item) => item.kind === "book");
  const topics = indexItems.filter((item) => item.kind === "topic");

  assert.equal(posts.length, 2);
  assert.equal(books.length, 15);
  assert.equal(topics.length, 4);

  const rawJson = JSON.stringify(indexItems);
  assert.doesNotMatch(rawJson, /978\d{10}/);

  const atlas = books.find((item) => item.title === "Atlas of the Heart");
  assert.ok(atlas);
  assert.equal(atlas.url, "/books/#book-atlas-of-the-heart");
  assert.match(atlas.body, /foreboding joy/i);

  const systems = books.find((item) => item.title === "Thinking in Systems");
  assert.ok(systems);
  assert.equal(systems.url, "/books/reading-list/#book-thinking-in-systems");
});

test("search finds full-text post and book-note matches against the real index", () => {
  const noteHit = search.searchItems(indexItems, "borrowed phrasing");
  assert.equal(noteHit[0]?.item.url, "/writing/the-archive-is-not-a-memory/");
  assert.match(noteHit[0]?.snippet, /borrowed phrasing/i);

  const bookHit = search.searchItems(indexItems, "foreboding joy");
  assert.equal(bookHit[0]?.item.url, "/books/#book-atlas-of-the-heart");
  assert.match(bookHit[0]?.snippet, /foreboding joy/i);

  const authorHit = search.searchItems(indexItems, "meadows");
  assert.equal(authorHit[0]?.item.url, "/books/reading-list/#book-thinking-in-systems");

  const diacriticHit = search.searchItems(indexItems, "brene");
  assert.equal(diacriticHit[0]?.item.url, "/books/#book-atlas-of-the-heart");

  const topicHit = search.searchItems(indexItems, "social media");
  assert.ok(topicHit.some((result) => result.item.url === "/topics/social-media/"));
});

test("every search index URL and anchor resolves to a built file and element id", () => {
  for (const item of indexItems) {
    const [pathname, hash] = item.url.split("#");
    const filePath = `dist${pathname.endsWith("/") ? `${pathname}index.html` : pathname}`;
    assert.ok(existsSync(filePath), `Missing target file ${filePath} for ${item.id}`);
    if (hash) {
      const html = readFileSync(filePath, "utf8");
      assert.ok(html.includes(`id="${hash}"`), `Missing anchor #${hash} in ${filePath}`);
    }
  }
});

test("pages render the search trigger, modal dialog, book hash script, and reading list anchors", () => {
  for (const html of [homeHtml, booksHtml, readingListHtml]) {
    assert.match(html, /data-search-trigger/);
    assert.match(html, /data-search-dialog/);
    assert.match(html, /id="site-search-input"/);
  }

  assert.match(booksHtml, /openHashedBookNote|details\.book-details/);
  assert.match(readingListHtml, /id="book-thinking-in-systems"/);
});
