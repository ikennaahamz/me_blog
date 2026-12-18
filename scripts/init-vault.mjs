import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

const VAULT_DIRS = [
  ".obsidian",
  "inbox",
  "drafts/essays",
  "drafts/notes",
  "drafts/books",
  "ready/posts",
  "ready/books",
  "assets/books",
  "templates",
];

const TEMPLATE_FILES = [
  ["README.md", "README.md"],
  ["essay.md", "templates/essay.md"],
  ["note.md", "templates/note.md"],
  ["book.md", "templates/book.md"],
];

const OBSIDIAN_FILES = {
  ".obsidian/app.json": JSON.stringify(
    {
      newFileLocation: "folder",
      newFileFolderPath: "inbox",
      attachmentFolderPath: "assets/books",
    },
    null,
    2,
  ) + "\n",
  ".obsidian/templates.json": JSON.stringify(
    {
      folder: "templates",
      dateFormat: "YYYY-MM-DD",
    },
    null,
    2,
  ) + "\n",
};

export function initVault({
  vaultDir = path.join(DEFAULT_REPO_ROOT, "vault"),
  templateDir = path.join(DEFAULT_REPO_ROOT, "docs/vault-templates"),
} = {}) {
  const createdDirs = [];
  const createdFiles = [];
  const skippedFiles = [];

  for (const relDir of VAULT_DIRS) {
    const absDir = path.join(vaultDir, relDir);
    if (!existsSync(absDir)) {
      mkdirSync(absDir, { recursive: true });
      createdDirs.push(relDir);
    }
  }

  for (const [sourceName, targetRel] of TEMPLATE_FILES) {
    const sourcePath = path.join(templateDir, sourceName);
    const targetPath = path.join(vaultDir, targetRel);
    if (existsSync(targetPath)) {
      skippedFiles.push(targetRel);
      continue;
    }
    mkdirSync(path.dirname(targetPath), { recursive: true });
    copyFileSync(sourcePath, targetPath);
    createdFiles.push(targetRel);
  }

  for (const [targetRel, content] of Object.entries(OBSIDIAN_FILES)) {
    const targetPath = path.join(vaultDir, targetRel);
    if (existsSync(targetPath)) {
      skippedFiles.push(targetRel);
      continue;
    }
    mkdirSync(path.dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, content, "utf8");
    createdFiles.push(targetRel);
  }

  return { vaultDir, createdDirs, createdFiles, skippedFiles };
}

function parseArgs(argv) {
  let vaultDir = path.join(DEFAULT_REPO_ROOT, "vault");
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dir") {
      const value = argv[i + 1];
      if (!value) throw new Error("Missing path after --dir");
      vaultDir = path.resolve(value);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}\nUsage: node scripts/init-vault.mjs [--dir <path>]`);
    }
  }
  return { vaultDir };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const { vaultDir } = parseArgs(process.argv.slice(2));
    const result = initVault({ vaultDir });
    console.log(`Vault initialized at ${result.vaultDir}`);
    console.log(`  Created directories: ${result.createdDirs.length}`);
    console.log(`  Created files: ${result.createdFiles.length}`);
    if (result.skippedFiles.length > 0) {
      console.log(`  Kept existing files: ${result.skippedFiles.join(", ")}`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
