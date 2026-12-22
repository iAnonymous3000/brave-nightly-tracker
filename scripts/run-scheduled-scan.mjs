import { createHash } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { runScan } from "../src/lib/scan-service.js";
import {
  assertScheduledScanStateSafeToUpdate,
  buildNextScheduledScanState,
  buildScheduledScanArtifact,
  resolveScheduledMergedSince,
  sanitizeScheduledScanState,
  scheduledScanExitCode,
} from "../src/lib/scheduled-scan.js";
import { isoDate } from "../src/lib/tracker-core.js";
import { loadMockScanResults } from "../src/lib/mock-data.js";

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

// A missing state file is a legitimate first run. A present but unreadable file
// is durable evidence we must preserve: treating it as "no state" would let the
// default seven-day lookback overwrite years of recorded Nightly intent.
async function readJsonFileOrNull(filePath) {
  try {
    const raw = await readFile(filePath, "utf8");
    const state = JSON.parse(raw);
    // The last pre-retry checkpoint on the personal scan-data branch lacked
    // both queue fields. Upgrade only that exact file in memory. A damaged
    // modern checkpoint must still fail validation rather than lose retries.
    if (createHash("sha256").update(raw).digest("hex") ===
        "f2136159ab8d9030941f2a17d4fc930d26e7a045f7b0fb3e299d7777cc72bd43") {
      state.pending_enrichment_pr_numbers = [];
      state.last_run.pending_enrichment_pr_numbers = [];
    }
    return state;
  } catch (error) {
    if (error?.code === "ENOENT") return undefined;
    if (error instanceof SyntaxError) {
      throw new Error(
        `Scheduled scan state at "${filePath}" is corrupt; refusing to overwrite it (${error.message}). `
        + "Restore a known-good revision or explicitly replace the file before retrying.",
        { cause: error }
      );
    }
    throw error;
  }
}

async function writeJsonFile(filePath, value) {
  await mkdir(dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.tmp-${process.pid}`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    await rename(temporaryPath, filePath);
  } catch (error) {
    await unlink(temporaryPath).catch(() => {});
    throw error;
  }
}

const options = parseArgs(process.argv.slice(2));
const owner = options.owner || "brave";
const repo = options.repo || "brave-core";
const now = new Date();
const stateFile = resolve(options["state-file"] || "data/scheduled-scan-state.json");
const outputFile = resolve(options["output-file"] || "data/latest-scheduled-scan.json");
const token = process.env.BRAVE_SCAN_GITHUB_TOKEN || process.env.GITHUB_TOKEN || "";
const useFixtures = ["1", "true", "yes"].includes(String(options["use-fixtures"] || "").toLowerCase());

// A fixture run writes fabricated records. Defaulting it to the production
// state and artifact paths would let one mistyped command overwrite real scan
// state, so require both destinations to be named explicitly.
if (useFixtures && (!options["state-file"] || !options["output-file"])) {
  throw new Error(
    "--use-fixtures requires explicit --state-file and --output-file paths so fabricated records cannot overwrite production scan state."
  );
}

if (options["merged-since"] && !isoDate(options["merged-since"])) {
  throw new Error(`--merged-since value "${options["merged-since"]}" is not a parseable date.`);
}

const startupWarnings = [];
const previousRaw = await readJsonFileOrNull(stateFile);
if (previousRaw !== undefined) assertScheduledScanStateSafeToUpdate(previousRaw, { owner, repo, now });
const previousState = sanitizeScheduledScanState(previousRaw ?? null, { owner, repo });
const mergedSince = isoDate(options["merged-since"]) || resolveScheduledMergedSince(previousState, now);
const pendingEnrichment = new Set(previousState.pending_enrichment_pr_numbers);
const retryRecords = previousState.records.filter((record) => pendingEnrichment.has(record.pr_number));

console.log(`Running scheduled scan for ${owner}/${repo}`);
console.log(`Merged since: ${mergedSince}`);
if (useFixtures) {
  console.log("Fixture mode enabled for scheduled scan.");
}

const result = await runScan({
  owner,
  repo,
  existingRecords: previousState.records,
  retryRecords,
  scanHistory: previousState.scan_history,
  starred: [],
  token,
  useFixtures,
  mergedSince,
  now,
  fixtureLoader: useFixtures ? loadMockScanResults : undefined,
  // The scheduled state is a committed JSON file, not browser storage. It has no
  // quota to defend, and dropping history here would discard the Nightly
  // evidence that no replay can rebuild.
  pruneOptions: { enabled: false },
});

result.warnings = [...startupWarnings, ...result.warnings];

const nextState = buildNextScheduledScanState({
  previousState,
  owner,
  repo,
  mergedSince,
  result,
  scanAt: result.scanAt,
});
assertScheduledScanStateSafeToUpdate(nextState, { owner, repo, now: new Date() });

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
if (artifact.pending_enrichment_pr_numbers.length) {
  const noun = artifact.pending_enrichment_pr_numbers.length === 1 ? "PR remains" : "PRs remain";
  console.log(`::warning title=Pending file enrichment::${artifact.pending_enrichment_pr_numbers.length} ${noun} queued for retry.`);
}

// A soft-blocked scan produced useful diagnostics but not a trustworthy new
// checkpoint. Make that distinction visible to Actions so the write job cannot
// commit a no-progress state behind two green checks.
process.exitCode = scheduledScanExitCode(artifact);
