import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const scanRoots = [
  "index.html",
  "vite.config.js",
  "src",
  "scripts",
];

const skippedDirectories = new Set([
  "node_modules",
  "dist",
  "coverage",
  ".git",
]);
const skippedFiles = new Set([
  "scripts/security-check.mjs",
]);

const forbiddenPatterns = [
  {
    name: "dangerouslySetInnerHTML",
    pattern: /\bdangerouslySetInnerHTML\b/,
  },
  {
    name: "direct HTML writes",
    pattern: /\.(?:innerHTML|outerHTML)\s*=/,
  },
  {
    name: "document.write",
    pattern: /\bdocument\.write\s*\(/,
  },
  {
    name: "eval",
    pattern: /\beval\s*\(/,
  },
  {
    name: "new Function",
    pattern: /\bnew\s+Function\s*\(/,
  },
  {
    name: "persisted GitHub token",
    pattern: /storageSetJSON\s*\([^,\n]+,\s*[^)\n]*githubToken/,
  },
];

async function collectFiles(path) {
  const fullPath = join(root, path);
  const entries = await readdir(fullPath, { withFileTypes: true }).catch(async (error) => {
    if (error?.code === "ENOTDIR") return null;
    throw error;
  });

  if (entries === null) return [fullPath];

  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (skippedDirectories.has(entry.name)) continue;
      files.push(...await collectFiles(join(path, entry.name)));
    } else if (/\.(?:html|js|jsx|mjs|json|yml|yaml)$/.test(entry.name)) {
      files.push(join(fullPath, entry.name));
    }
  }
  return files;
}

const files = (await Promise.all(scanRoots.map((path) => collectFiles(path)))).flat();
const findings = [];

for (const file of files) {
  const relativePath = relative(root, file);
  if (skippedFiles.has(relativePath)) continue;
  const content = await readFile(file, "utf8");
  for (const check of forbiddenPatterns) {
    const match = check.pattern.exec(content);
    if (!match) continue;

    const line = content.slice(0, match.index).split("\n").length;
    findings.push(`${relativePath}:${line} matched ${check.name}`);
  }
}

if (findings.length) {
  console.error("Security static check failed:");
  for (const finding of findings) console.error(`- ${finding}`);
  process.exitCode = 1;
} else {
  console.log(`Security static check passed for ${files.length} files.`);
}
