import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { planImport, reviewViews } from "../src/lib/review-queue.js";
import { sanitizeScheduledScanArtifact, scheduledArtifactImportBlockers } from "../src/lib/scheduled-scan.js";
import {
  readVerificationHistory, sameScan, verificationHistory, verificationScan,
} from "../src/lib/verification-history.js";

// Re-run the same import and evidence checks as a fresh viewer at the time
// of observation. The public app still enforces its normal freshness cutoff.
function observation(snapshot, now, recorded) {
  const raw = snapshot?.runtime_report;
  const clock = new Date(raw?.checked_at ?? snapshot?.generated_at);
  if (snapshot?.snapshot_kind !== "rolling" || !snapshot.row_count || clock > now
    || scheduledArtifactImportBlockers(snapshot, { now: clock }).length) {
    throw new Error("Invalid queue or observation time.");
  }
  if (raw == null) return null;
  const state = planImport(sanitizeScheduledScanArtifact(snapshot), {
    records: [], pending: [], scanHistory: [], warnings: [],
  });
  const { runtime, proof } = reviewViews(state.records, state.coverage, clock);
  const scan = verificationScan(runtime);
  // A new recipe can make an older plan impossible to reconstruct. Keep
  // an already validated historical record only for that exact old run.
  // No earlier result can ever substitute for the incoming observation.
  if (!scan && recorded && raw.batch_id === snapshot.batch_id
    && raw.run_id === recorded.runId && raw.attempt === recorded.attempt && raw.checked_at === recorded.checkedAt
    && raw.version === recorded.version && raw.tag_sha === recorded.tag && raw.browser_sha === recorded.browser
    && proof?.version === recorded.version && proof.tag_sha === recorded.tag && proof.browser_sha === recorded.browser
    && Array.isArray(raw.results) && Array.isArray(raw.generated ?? [])) {
    const ids = [...raw.results, ...raw.generated ?? []].map((check) => check?.id).sort();
    if (ids.length === recorded.checks.length && recorded.checks.map((c) => c.id).sort().every((id, i) => id === ids[i])) {
      return recorded;
    }
  }
  if (!scan || scan.checks.length !== raw.results.length + (raw.generated?.length ?? 0)) {
    throw new Error("Runtime evidence failed validation.");
  }
  return scan;
}

function append(scans, scan) {
  if (!scan || sameScan(scans.at(-1), scan)) return;
  if (scans.some((s) => s.runId === scan.runId && s.attempt === scan.attempt)
    || Date.parse(scans.at(-1)?.checkedAt) >= Date.parse(scan.checkedAt)) {
    throw new Error("Conflicting run identity or scan order.");
  }
  scans.push(scan);
}

export function updateHistory(snapshot, previous, history, now = new Date()) {
  const saved = history === undefined ? verificationHistory([]) : readVerificationHistory(history, undefined, now);
  if (!saved) throw new Error("Invalid previous history.");
  const scans = [...saved.scans];
  if (previous !== undefined) append(scans, observation(previous, now, scans.at(-1)));
  const current = observation(snapshot, now);
  append(scans, current);
  const result = verificationHistory(scans);
  return { history: result, missing: !current, drop: !current || result.changes.some((change) => change.drop) };
}

async function readJson(path, optional = false) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (optional && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function writeHistory(input, directory, output) {
  const [snapshot, previous, history] = await Promise.all([
    readJson(input), readJson(join(directory, "queue-snapshot.json"), true),
    readJson(join(directory, "verification-history.json"), true),
  ]);
  const result = updateHistory(snapshot, previous, history);
  const temporary = output + ".new-" + process.pid;
  await writeFile(temporary, JSON.stringify(result.history) + "\n", { flag: "wx" });
  await rename(temporary, output);
  return result;
}

if (import.meta.main) {
  try {
    if (process.argv.length !== 5) throw new Error("Expected a snapshot, previous directory and output.");
    const { history, missing, drop } = await writeHistory(...process.argv.slice(2));
    console.log("Saved verification history for", history.scans.length, "scans.");
    if (missing) {
      console.warn("::warning::No runtime report for this scan. Earlier results are historical only.");
    } else {
      for (const change of history.changes) {
        const level = change.drop ? "warning" : "notice";
        console.log("::" + level + "::" + change.platform + " " + change.id
          + " changed from " + (change.from ?? "no earlier result") + " to " + change.to + ".");
      }
    }
    if (drop) process.exitCode = 2;
  } catch {
    // JSON errors may contain untrusted PR text. Emit only a fixed message.
    console.error("::error::Could not update verification history. Check queue validation, run identities, scan order and output path.");
    process.exitCode = 1;
  }
}
