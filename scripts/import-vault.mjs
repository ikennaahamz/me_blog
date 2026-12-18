import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

const COVER_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const FORBIDDEN_ACTIVITY_TAGS = new Set(["writing", "learning", "notes", "essay", "projects"]);
const POST_DIR_HINTS = new Set(["posts", "post", "essays", "essay", "notes", "note"]);
const BOOK_DIR_HINTS = new Set(["books", "book"]);

function normalizeNewlines(text) {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

function toPosixPath(value) {
  return value.split(path.sep).join("/");
}

function isInsideDir(candidate, parentDir) {
  const relative = path.relative(parentDir, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function stripInlineComment(raw) {
  let quote = null;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote === '"' && ch === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

function parseQuotedString(raw) {
  const quote = raw[0];
  let out = "";
  let i = 1;
  while (i < raw.length) {
    const ch = raw[i];
    if (quote === '"' && ch === "\\") {
      const next = raw[i + 1];
      if (next === undefined) throw new Error(`Unterminated escape in ${raw}`);
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "r") out += "\r";
      else if (next === '"' || next === "\\") out += next;
      else out += `\\${next}`;
      i += 2;
      continue;
    }
    if (quote === "'" && ch === "'" && raw[i + 1] === "'") {
      out += "'";
      i += 2;
      continue;
    }
    if (ch === quote) {
      const rest = raw.slice(i + 1).trim();
      if (rest.length > 0) {
        throw new Error(`Unexpected trailing characters after quoted string: ${raw}`);
      }
      return out;
    }
    out += ch;
    i += 1;
  }
  throw new Error(`Unterminated quoted string: ${raw}`);
}

function splitFlowItems(inner) {
  const items = [];
  let current = "";
  let quote = null;
  let escaped = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (quote === '"' && ch === "\\") {
      current += ch;
      escaped = true;
      continue;
    }
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ",") {
      items.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (quote) throw new Error(`Unterminated quote inside flow array: [${inner}]`);
  const tail = current.trim();
  if (tail.length > 0 || items.length > 0) items.push(tail);
  return items;
}

function parseScalar(raw) {
  const value = raw.trim();
  if (value === "" || value === "null" || value === "~") return null;
  if (value === "true") return true;
  if (value === "false") return false;
  if (value.startsWith('"') || value.startsWith("'")) {
    return parseQuotedString(value);
  }
  if (value.startsWith("[")) {
    if (!value.endsWith("]")) {
      throw new Error(`Unclosed flow array: ${value}`);
    }
    const inner = value.slice(1, -1).trim();
    if (inner === "") return [];
    const parts = splitFlowItems(inner);
    if (parts.some((part) => part === "")) {
      throw new Error(`Empty element in flow array: ${value}`);
    }
    return parts.map(parseScalar);
  }
  return value;
}

export function parseFrontmatter(raw) {
  const normalized = normalizeNewlines(raw);
  if (!normalized.startsWith("---\n") && normalized !== "---") {
    return { hasFrontmatter: false, data: {}, body: normalized };
  }

  let endIndex = -1;
  let bodyStart = -1;
  if (normalized.startsWith("---\n---\n") || normalized === "---\n---") {
    endIndex = 4;
    bodyStart = normalized === "---\n---" ? normalized.length : 8;
  } else {
    const closeMatch = normalized.slice(4).match(/(?:^|\n)---(?:\n|$)/);
    if (!closeMatch || closeMatch.index === undefined) {
      throw new Error("Unclosed YAML frontmatter delimiter '---'");
    }
    endIndex = 4 + closeMatch.index;
    bodyStart = 4 + closeMatch.index + closeMatch[0].length;
  }

  const block = normalized.slice(4, endIndex);
  const body = normalized.slice(bodyStart);
  const lines = block ? block.split("\n") : [];
  const data = {};

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    if (/^\s/.test(line)) {
      throw new Error(`Unexpected indentation in frontmatter line ${i + 1}: "${line}"`);
    }

    const match = line.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:(?:\s*(.*))?$/);
    if (!match) {
      throw new Error(`Invalid frontmatter line ${i + 1}: "${line}"`);
    }

    const key = match[1];
    if (Object.hasOwn(data, key)) {
      throw new Error(`Duplicate frontmatter key "${key}"`);
    }

    const rawRest = stripInlineComment(match[2] ?? "").trim();
    if (rawRest === "|" || rawRest === ">" || rawRest === "|-" || rawRest === ">-") {
      throw new Error(`Unsupported multiline YAML scalar for key "${key}"`);
    }

    if (rawRest === "") {
      const items = [];
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        const nextTrimmed = nextLine.trim();
        if (nextTrimmed === "" || nextTrimmed.startsWith("#")) {
          j += 1;
          continue;
        }
        if (/^\t/.test(nextLine)) {
          throw new Error(`Tab indentation is not supported in frontmatter line ${j + 1}`);
        }
        const itemMatch = nextLine.match(/^\s+-\s*(.*)$/);
        if (itemMatch) {
          const itemRaw = stripInlineComment(itemMatch[1]).trim();
          items.push(itemRaw === "" ? "" : parseScalar(itemRaw));
          j += 1;
          continue;
        }
        if (/^\s+/.test(nextLine)) {
          throw new Error(`Nested mappings are not supported for key "${key}" (line ${j + 1})`);
        }
        break;
      }

      if (items.length > 0) {
        data[key] = items;
        i = j - 1;
      } else {
        data[key] = null;
      }
    } else {
      data[key] = parseScalar(rawRest);
    }
  }

  return { hasFrontmatter: true, data, body };
}

export function slugifyFilename(fileName) {
  const stem = fileName.replace(/\.md$/i, "");
  return stem
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function parseDateField(value, fieldName) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`"${fieldName}" must be a valid YYYY-MM-DD or ISO date`);
  }
  const trimmed = value.trim();
  const dateOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day
    ) {
      throw new Error(`"${fieldName}" is not a real calendar date: "${trimmed}"`);
    }
    return trimmed;
  }

  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const timestamp = Date.parse(trimmed);
    if (!Number.isNaN(timestamp)) return trimmed;
  }

  throw new Error(`"${fieldName}" must be a valid YYYY-MM-DD or ISO date, got "${trimmed}"`);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function hasUnexpandedTemplateToken(value) {
  return /\{\{[^}]+\}\}/.test(value);
}

function findWikilinkWarnings(body) {
  const withoutCode = body
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]*`/g, "");
  const matches = withoutCode.match(/!?\[\[[^\]]+\]\]/g) ?? [];
  if (matches.length === 0) return [];
  const sample = [...new Set(matches)].slice(0, 3).join(", ");
  return [
    `Found ${matches.length} Obsidian wikilink/embed ${matches.length === 1 ? "syntax token" : "syntax tokens"} (${sample}); Astro does not convert these automatically.`,
  ];
}

function detectCollection(relPath, data) {
  if (data.collection !== undefined && data.collection !== null && data.collection !== "") {
    if (typeof data.collection !== "string") {
      throw new Error(`"collection" must be "post" or "book"`);
    }
    const normalized = data.collection.trim().toLowerCase();
    if (normalized === "post" || normalized === "posts") return "posts";
    if (normalized === "book" || normalized === "books") return "books";
    throw new Error(`Invalid collection "${data.collection}" (expected "post" or "book")`);
  }

  const dirs = toPosixPath(relPath).toLowerCase().split("/").slice(0, -1).reverse();
  for (const dir of dirs) {
    if (BOOK_DIR_HINTS.has(dir)) return "books";
    if (POST_DIR_HINTS.has(dir)) return "posts";
  }

  if (data.type === "essay" || data.type === "note") return "posts";
  if (data.author !== undefined || data.authorSort !== undefined) return "books";

  return null;
}

function evaluateReadiness(relPath, data) {
  const dirs = toPosixPath(relPath).toLowerCase().split("/").slice(0, -1);
  const inReadyDir = dirs.includes("ready");

  if (data.publish !== undefined && data.publish !== null && typeof data.publish !== "boolean") {
    return { ready: false, error: `"publish" must be true or false` };
  }
  if (data.draft !== undefined && data.draft !== null && typeof data.draft !== "boolean") {
    return { ready: false, error: `"draft" must be true or false` };
  }

  if (data.publish === true && data.draft === true) {
    return {
      ready: false,
      warning: `Skipped because both publish: true and draft: true are set; remove draft: true or set draft: false.`,
    };
  }
  if (data.draft === true) return { ready: false };
  if (data.publish === true) return { ready: true };
  if (inReadyDir && data.publish !== false) return { ready: true };
  return { ready: false };
}

function resolveBookCover({ rawCover, sourceFilePath, sourceDir, assetsBooksDir, slug }) {
  if (/^https?:\/\//i.test(rawCover)) {
    return { coverField: rawCover, assetCopy: null };
  }

  const candidates = [
    { base: sourceDir, file: path.resolve(path.dirname(sourceFilePath), rawCover) },
    { base: sourceDir, file: path.resolve(sourceDir, rawCover) },
    {
      base: path.resolve(sourceDir, "assets/books"),
      file: path.resolve(sourceDir, "assets/books", rawCover),
    },
  ];

  for (const { base, file } of candidates) {
    if (!isInsideDir(file, base)) continue;
    if (existsSync(file) && statSync(file).isFile()) {
      const ext = path.extname(file).toLowerCase();
      if (!COVER_EXTENSIONS.has(ext)) {
        throw new Error(
          `Unsupported book cover extension "${ext}" for "${rawCover}" (use .jpg, .jpeg, .png, or .webp)`,
        );
      }
      const targetFileName = `${slug}${ext}`;
      return {
        coverField: `../../assets/books/${targetFileName}`,
        assetCopy: {
          sourcePath: file,
          targetPath: path.join(assetsBooksDir, targetFileName),
        },
      };
    }
  }

  const normalizedExisting = rawCover.replace(/\\/g, "/");
  if (normalizedExisting.startsWith("../../assets/books/")) {
    const existingName = normalizedExisting.slice("../../assets/books/".length);
    const existingPath = path.resolve(assetsBooksDir, existingName);
    if (isInsideDir(existingPath, assetsBooksDir) && existsSync(existingPath) && statSync(existingPath).isFile()) {
      const ext = path.extname(existingPath).toLowerCase();
      if (!COVER_EXTENSIONS.has(ext)) {
        throw new Error(`Unsupported book cover extension "${ext}" for "${rawCover}"`);
      }
      return {
        coverField: `../../assets/books/${toPosixPath(path.relative(assetsBooksDir, existingPath))}`,
        assetCopy: null,
      };
    }
  }

  const attemptedOutside = path.resolve(path.dirname(sourceFilePath), rawCover);
  if (!isInsideDir(attemptedOutside, sourceDir)) {
    throw new Error(`Book cover path escapes the source directory: "${rawCover}"`);
  }

  throw new Error(`Book cover file not found: "${rawCover}"`);
}

function formatBody(body) {
  const trimmed = body.replace(/^\n+/, "").trimEnd();
  return trimmed.length > 0 ? `${trimmed}\n` : "";
}

function buildPostDocument(data, body, warnings) {
  if (!isNonEmptyString(data.title)) throw new Error(`Missing required "title"`);
  if (hasUnexpandedTemplateToken(data.title)) {
    throw new Error(`"title" still contains an Obsidian template token: "${data.title}"`);
  }
  if (!isNonEmptyString(data.description)) throw new Error(`Missing required "description"`);

  const publishedAt = parseDateField(data.publishedAt, "publishedAt");
  const updatedAt =
    data.updatedAt === undefined || data.updatedAt === null || data.updatedAt === ""
      ? null
      : parseDateField(data.updatedAt, "updatedAt");

  if (data.type !== "essay" && data.type !== "note") {
    throw new Error(`"type" must be "essay" or "note", got ${JSON.stringify(data.type)}`);
  }

  let tags = [];
  if (data.tags !== undefined && data.tags !== null) {
    if (!Array.isArray(data.tags)) {
      throw new Error(`"tags" must be a YAML list of strings`);
    }
    const seen = new Set();
    for (const rawTag of data.tags) {
      if (typeof rawTag !== "string" || rawTag.trim() === "") {
        throw new Error(`Every tag must be a non-empty string`);
      }
      const tag = rawTag.trim().toLowerCase();
      if (!seen.has(tag)) {
        seen.add(tag);
        tags.push(tag);
      }
    }
  }

  for (const tag of tags) {
    if (FORBIDDEN_ACTIVITY_TAGS.has(tag)) {
      warnings.push(
        `Tag "${tag}" is an activity tag; AGENTS.md recommends subject tags such as attention, philosophy, social-media, or tech.`,
      );
    }
  }

  const lines = [
    "---",
    `title: ${JSON.stringify(data.title.trim())}`,
    `description: ${JSON.stringify(data.description.trim())}`,
    `publishedAt: ${publishedAt}`,
  ];
  if (updatedAt) lines.push(`updatedAt: ${updatedAt}`);
  lines.push(`type: ${data.type}`);
  if (tags.length > 0) {
    lines.push("tags:");
    for (const tag of tags) lines.push(`  - ${tag}`);
  }
  lines.push("draft: false", "---");

  const formattedBody = formatBody(body);
  return formattedBody ? `${lines.join("\n")}\n\n${formattedBody}` : `${lines.join("\n")}\n`;
}

function buildBookDocument({ data, body, sourceFilePath, sourceDir, assetsBooksDir, slug }) {
  if (!isNonEmptyString(data.title)) throw new Error(`Missing required "title"`);
  if (hasUnexpandedTemplateToken(data.title)) {
    throw new Error(`"title" still contains an Obsidian template token: "${data.title}"`);
  }
  if (!isNonEmptyString(data.author)) throw new Error(`Missing required "author"`);
  if (!isNonEmptyString(data.authorSort)) throw new Error(`Missing required "authorSort"`);

  const isbn = isNonEmptyString(data.isbn) ? data.isbn.trim() : null;
  const summary = isNonEmptyString(data.summary) ? data.summary.trim() : null;

  let coverField = null;
  let assetCopy = null;
  if (isNonEmptyString(data.cover)) {
    const resolved = resolveBookCover({
      rawCover: data.cover.trim(),
      sourceFilePath,
      sourceDir,
      assetsBooksDir,
      slug,
    });
    coverField = resolved.coverField;
    assetCopy = resolved.assetCopy;
  }

  const lines = [
    "---",
    `title: ${JSON.stringify(data.title.trim())}`,
    `author: ${JSON.stringify(data.author.trim())}`,
    `authorSort: ${JSON.stringify(data.authorSort.trim())}`,
  ];
  if (isbn) lines.push(`isbn: ${JSON.stringify(isbn)}`);
  if (summary) lines.push(`summary: ${JSON.stringify(summary)}`);
  if (coverField) lines.push(`cover: ${JSON.stringify(coverField)}`);
  lines.push("draft: false", "---");

  const formattedBody = formatBody(body);
  return {
    content: formattedBody ? `${lines.join("\n")}\n\n${formattedBody}` : `${lines.join("\n")}\n`,
    assetCopy,
  };
}

function walkMarkdownFiles(rootDir, currentDir = rootDir) {
  const results = [];
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const fullPath = path.join(currentDir, entry.name);
    const relPath = toPosixPath(path.relative(rootDir, fullPath));
    const segments = relPath.toLowerCase().split("/");

    if (entry.isDirectory()) {
      if (segments.includes("templates")) continue;
      results.push(...walkMarkdownFiles(rootDir, fullPath));
      continue;
    }

    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue;
    if (relPath.toLowerCase() === "readme.md") continue;
    results.push({ fullPath, relPath });
  }
  return results.sort((left, right) => left.relPath.localeCompare(right.relPath));
}

function getFileStatus(targetPath, nextContent) {
  if (!existsSync(targetPath)) return "create";
  const current = readFileSync(targetPath, "utf8");
  return current === nextContent ? "unchanged" : "update";
}

function getAssetStatus(sourcePath, targetPath) {
  if (!existsSync(targetPath)) return "create";
  const current = readFileSync(targetPath);
  const next = readFileSync(sourcePath);
  return current.equals(next) ? "unchanged" : "update";
}

export function importVault({
  sourceDir = path.join(DEFAULT_REPO_ROOT, "vault"),
  postsDir = path.join(DEFAULT_REPO_ROOT, "src/content/posts"),
  booksDir = path.join(DEFAULT_REPO_ROOT, "src/content/books"),
  assetsBooksDir = path.join(DEFAULT_REPO_ROOT, "src/assets/books"),
  dryRun = false,
} = {}) {
  const resolvedSource = path.resolve(sourceDir);
  if (!existsSync(resolvedSource) || !statSync(resolvedSource).isDirectory()) {
    return {
      ok: false,
      dryRun,
      sourceDir: resolvedSource,
      imported: [],
      assets: [],
      skipped: [],
      warnings: [],
      errors: [
        {
          file: resolvedSource,
          message: `Source directory does not exist. Run "npm run vault:init" or pass --dir <path>.`,
        },
      ],
    };
  }

  const files = walkMarkdownFiles(resolvedSource);
  const plannedWrites = [];
  const plannedAssets = [];
  const skipped = [];
  const warnings = [];
  const errors = [];
  const claimedTargets = new Map();

  for (const { fullPath, relPath } of files) {
    const raw = readFileSync(fullPath, "utf8");
    const inReadyDir = toPosixPath(relPath).toLowerCase().split("/").slice(0, -1).includes("ready");

    let parsed;
    try {
      parsed = parseFrontmatter(raw);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const looksPublished = /^\s*publish\s*:\s*true\b/m.test(normalizeNewlines(raw));
      if (inReadyDir || looksPublished) {
        errors.push({ file: relPath, message });
      } else {
        skipped.push(relPath);
        warnings.push({ file: relPath, message: `Skipped unready note with unreadable frontmatter: ${message}` });
      }
      continue;
    }

    const readiness = evaluateReadiness(relPath, parsed.data);
    if (readiness.error) {
      errors.push({ file: relPath, message: readiness.error });
      continue;
    }
    if (readiness.warning) {
      warnings.push({ file: relPath, message: readiness.warning });
    }
    if (!readiness.ready) {
      skipped.push(relPath);
      continue;
    }

    if (!parsed.hasFrontmatter) {
      errors.push({ file: relPath, message: "Ready note is missing YAML frontmatter" });
      continue;
    }

    const slug = slugifyFilename(path.basename(fullPath));
    if (!slug) {
      errors.push({ file: relPath, message: "Could not derive a valid slug from filename" });
      continue;
    }

    try {
      const collection = detectCollection(relPath, parsed.data);
      if (!collection) {
        throw new Error(
          `Could not determine whether this note is a post or a book. Put it under ready/posts/ or ready/books/, or set collection: post|book.`,
        );
      }

      const fileWarnings = [...findWikilinkWarnings(parsed.body)];
      let content;
      let targetPath;
      let assetCopy = null;

      if (collection === "posts") {
        content = buildPostDocument(parsed.data, parsed.body, fileWarnings);
        targetPath = path.join(postsDir, `${slug}.md`);
      } else {
        const built = buildBookDocument({
          data: parsed.data,
          body: parsed.body,
          sourceFilePath: fullPath,
          sourceDir: resolvedSource,
          assetsBooksDir,
          slug,
        });
        content = built.content;
        assetCopy = built.assetCopy;
        targetPath = path.join(booksDir, `${slug}.md`);
      }

      const existingClaim = claimedTargets.get(targetPath);
      if (existingClaim) {
        errors.push({
          file: relPath,
          message: `Slug collision: "${slug}.md" is also produced by "${existingClaim}"`,
        });
        continue;
      }
      claimedTargets.set(targetPath, relPath);

      for (const message of fileWarnings) {
        warnings.push({ file: relPath, message });
      }

      plannedWrites.push({
        source: relPath,
        collection,
        slug,
        targetPath,
        content,
        status: getFileStatus(targetPath, content),
      });

      if (assetCopy) {
        plannedAssets.push({
          source: toPosixPath(path.relative(resolvedSource, assetCopy.sourcePath)),
          sourcePath: assetCopy.sourcePath,
          targetPath: assetCopy.targetPath,
          status: getAssetStatus(assetCopy.sourcePath, assetCopy.targetPath),
        });
      }
    } catch (error) {
      errors.push({ file: relPath, message: error instanceof Error ? error.message : String(error) });
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      dryRun,
      sourceDir: resolvedSource,
      imported: [],
      assets: [],
      skipped,
      warnings,
      errors,
    };
  }

  if (!dryRun) {
    for (const item of plannedWrites) {
      if (item.status === "unchanged") continue;
      mkdirSync(path.dirname(item.targetPath), { recursive: true });
      writeFileSync(item.targetPath, item.content, "utf8");
    }
    for (const asset of plannedAssets) {
      if (asset.status === "unchanged") continue;
      mkdirSync(path.dirname(asset.targetPath), { recursive: true });
      copyFileSync(asset.sourcePath, asset.targetPath);
    }
  }

  return {
    ok: true,
    dryRun,
    sourceDir: resolvedSource,
    imported: plannedWrites.map(({ content: _content, ...rest }) => rest),
    assets: plannedAssets,
    skipped,
    warnings,
    errors: [],
  };
}

function parseArgs(argv) {
  let sourceDir = path.join(DEFAULT_REPO_ROOT, "vault");
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--dir") {
      const value = argv[i + 1];
      if (!value) throw new Error("Missing path after --dir");
      sourceDir = path.resolve(value);
      i += 1;
    } else {
      throw new Error(
        `Unknown argument: ${arg}\nUsage: node scripts/import-vault.mjs [--dir <path>] [--dry-run]`,
      );
    }
  }

  return { sourceDir, dryRun };
}

function printReport(result) {
  const mode = result.dryRun ? " (dry run)" : "";
  console.log(`Vault import${mode} from ${result.sourceDir}`);

  if (result.imported.length > 0) {
    console.log("Imported:");
    for (const item of result.imported) {
      const relTarget = toPosixPath(path.relative(DEFAULT_REPO_ROOT, item.targetPath));
      console.log(`  [${item.status.toUpperCase()}] ${item.source} -> ${relTarget}`);
    }
  } else if (result.ok) {
    console.log("Imported: none (no ready notes found)");
  }

  if (result.assets.length > 0) {
    console.log("Book covers:");
    for (const asset of result.assets) {
      const relTarget = toPosixPath(path.relative(DEFAULT_REPO_ROOT, asset.targetPath));
      console.log(`  [${asset.status.toUpperCase()}] ${asset.source} -> ${relTarget}`);
    }
  }

  console.log(`Skipped (not ready): ${result.skipped.length}`);

  if (result.warnings.length > 0) {
    console.log("Warnings:");
    for (const warning of result.warnings) {
      console.log(`  [WARN] ${warning.file}: ${warning.message}`);
    }
  }

  if (result.errors.length > 0) {
    console.error("Errors (nothing was written):");
    for (const error of result.errors) {
      console.error(`  [ERROR] ${error.file}: ${error.message}`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const result = importVault(options);
    printReport(result);
    if (!result.ok) process.exit(1);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
