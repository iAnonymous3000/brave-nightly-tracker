import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { planImport, reviewViews } from "../src/lib/review-queue.js";
import { sanitizeScheduledScanArtifact, scheduledArtifactImportBlockers } from "../src/lib/scheduled-scan.js";

// Exercise the viewer's real import and attribution path, not just the producer's
// validators. Replay at publication time so historical checks do not expire here.
// The independent feed monitor and the live viewer still use the current clock.
function replay(snapshot, label, current = { records: [], pending: [], scanHistory: [], warnings: [] }) {
  const raw = snapshot?.runtime_report;
  const clock = new Date(raw?.checked_at ?? snapshot?.generated_at);
  const blockers = scheduledArtifactImportBlockers(snapshot, { now: clock });
  if (blockers.length) throw new Error(`${label}: ${blockers.join(" ")}`);
  if (clock.getTime() > Date.now()) throw new Error(`${label}: future check time.`);
  if (snapshot.snapshot_kind !== "rolling" || !snapshot.row_count) {
    throw new Error(`${label}: expected a nonempty rolling queue.`);
  }
  const state = planImport(sanitizeScheduledScanArtifact(snapshot), current);
  const view = reviewViews(state.records, state.coverage, clock);
  if (view.recentCount !== snapshot.row_count) {
    throw new Error(`${label}: viewer retained ${view.recentCount} of ${snapshot.row_count} rows.`);
  }
  if (raw != null) {
    if (!view.runtime || view.runtime.checks.length !== raw.results?.length + (raw.generated?.length ?? 0)) {
      throw new Error(`${label}: viewer rejected runtime checks. Verify schema, release, batch and test bindings before publishing.`);
    }
    for (const key of ["upstream", "portable"]) {
      const report = snapshot[key + "_report"];
      if (report != null && (!view[key] || view[key].results.length !== report.results?.length)) {
        throw new Error(`${label}: viewer rejected ${key} evidence. Verify run, release and test plan.`);
      }
    }
  } else if (view.runtime || view.counts.verified) {
    throw new Error(`${label}: viewer reused browser results on a scan without runtime evidence.`);
  }
  return { state, view };
}

export function checkCompatibility(snapshot, previous) {
  const { view } = replay(snapshot, "Incoming queue");
  if (previous !== undefined) {
    const { state } = replay(previous, "Published queue");
    const upgraded = replay(snapshot, "Saved queue upgrade", state).view;
    if (view.runtime && (!isDeepStrictEqual(view.counts, upgraded.counts)
      || !isDeepStrictEqual(view.runtime.checks, upgraded.runtime?.checks))) {
      throw new Error("Saved queue upgrade: fresh and returning viewers disagree on verification. Check cached evidence and merge handling.");
    }
  }
  return {
    rows: view.recentCount,
    checks: view.runtime?.checks.length ?? null,
    verified: view.counts.verified,
    upstream: view.upstream?.results.length ?? null,
    components: view.portable?.results.length ?? null,
  };
}

async function readSnapshot(path) {
  const bytes = await readFile(path, "utf8");
  try {
    return JSON.parse(bytes);
  } catch {
    throw new Error(`Invalid queue JSON in ${path}.`);
  }
}

if (import.meta.main) {
  try {
    const paths = process.argv.slice(2);
    if (paths.length < 1 || paths.length > 2) {
      throw new Error("Usage: node scripts/check-compatibility.mjs <snapshot.json> [previous.json]");
    }
    const result = checkCompatibility(...await Promise.all(paths.map(readSnapshot)));
    console.log(JSON.stringify({ compatible: true, upgradeChecked: paths.length === 2, ...result }));
    if (result.checks === null) console.warn("Scan only. No runtime report was supplied, so browser availability remains unknown.");
  } catch (error) {
    console.error(`Feed compatibility failed. ${error.message}`);
    process.exitCode = 1;
  }
}
