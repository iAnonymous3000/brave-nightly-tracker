import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { runScan } from "../src/lib/scan-service.js";
import {
  buildNextScheduledScanState,
  buildScheduledScanArtifact,
  resolveScheduledMergedSince,
  sanitizeScheduledScanState,
} from "../src/lib/scheduled-scan.js";
import {
  normalizeClassification,
  normalizeSearchItem,
  pickKeyPaths,
  shortDate,
  isoDate,
} from "../src/lib/tracker-core.js";

function parseArgs(argv) {
  const options = {};

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected argument "${token}". Expected --key value pairs.`);
    }

    const key = token.slice(2);
    const value = argv[index + 1];
    if (value == null || value.startsWith("--")) {
      if (key === "use-fixtures") {
        options[key] = "true";
        continue;
      }
      throw new Error(`Missing value for --${key}.`);
    }

    options[key] = value;
    index += 1;
  }

  return options;
}

async function readJsonFile(filePath) {
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    if (error instanceof SyntaxError) {
      throw new Error(`Could not parse JSON file "${filePath}": ${error.message}`, {
        cause: error,
      });
    }
    throw error;
  }
}

async function writeJsonFile(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function loadNodeMockScanResults() {
  const fixturePath = new URL("../src/fixtures/mock-scan.json", import.meta.url);
  const raw = await readFile(fixturePath, "utf8");
  const mockScan = JSON.parse(raw);
  const searchItems = mockScan.search.items.map(normalizeSearchItem);

  return searchItems.map((item) => {
    const detail = mockScan.details[String(item.pr_number)] || {};
    const files = mockScan.files[String(item.pr_number)] || [];
    const classification = normalizeClassification(mockScan.classifications[String(item.pr_number)], {
      ...item,
      changed_files_count: detail.changed_files ?? 0,
      key_paths: pickKeyPaths(files),
    });

    return {
      ...item,
      merged_at: shortDate(detail.merged_at || item.merged_at_full),
      merged_at_full: isoDate(detail.merged_at || item.merged_at_full),
      changed_files_count: detail.changed_files ?? 0,
      key_paths: pickKeyPaths(files),
      file_paths: files.map((file) => file.filename),
      ...classification,
      classifier_source: "fixture",
    };
  });
}

const options = parseArgs(process.argv.slice(2));
const owner = options.owner || "brave";
const repo = options.repo || "brave-core";
const now = new Date();
const stateFile = resolve(options["state-file"] || "data/scheduled-scan-state.json");
const outputFile = resolve(options["output-file"] || "data/latest-scheduled-scan.json");
const token = process.env.BRAVE_SCAN_GITHUB_TOKEN || process.env.GITHUB_TOKEN || "";
const useFixtures = ["1", "true", "yes"].includes(String(options["use-fixtures"] || "").toLowerCase());

const previousRaw = await readJsonFile(stateFile);
const previousState = sanitizeScheduledScanState(previousRaw, { owner, repo });
const mergedSince = options["merged-since"] || resolveScheduledMergedSince(previousState, now);

console.log(`Running scheduled scan for ${owner}/${repo}`);
console.log(`Merged since: ${mergedSince}`);
if (useFixtures) {
  console.log("Fixture mode enabled for scheduled scan.");
}

const result = await runScan({
  owner,
  repo,
  existingRecords: previousState.records,
  scanHistory: previousState.scan_history,
  starred: [],
  token,
  useFixtures,
  mergedSince,
  now,
  fixtureLoader: useFixtures ? loadNodeMockScanResults : undefined,
});

const nextState = buildNextScheduledScanState({
  previousState,
  owner,
  repo,
  mergedSince,
  result,
  scanAt: result.scanAt,
});

const artifact = buildScheduledScanArtifact({
  owner,
  repo,
  mergedSince,
  result,
  scanAt: result.scanAt,
});

await Promise.all([
  writeJsonFile(stateFile, nextState),
  writeJsonFile(outputFile, artifact),
]);

console.log(`Scan complete: ${artifact.latest_scan.new_pr_numbers.length} new, ${artifact.latest_scan.updated_pr_numbers.length} updated.`);
if (!artifact.checkpoint_advanced) {
  console.log("Checkpoint was not advanced.");
  for (const reason of artifact.checkpoint_blocked_reasons) {
    console.log(`- ${reason}`);
  }
}
if (artifact.warnings.length) {
  console.log(`Warnings: ${artifact.warnings.length}`);
  for (const warning of artifact.warnings) {
    console.log(`- ${warning}`);
  }
}
