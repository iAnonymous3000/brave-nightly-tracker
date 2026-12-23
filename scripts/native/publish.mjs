import { readFile, writeFile } from "node:fs/promises";
import { readNativeEvidence } from "../../src/lib/native-evidence.js";
import { planImport, reviewViews } from "../../src/lib/review-queue.js";
import { sanitizeScheduledScanArtifact, scheduledArtifactImportBlockers } from "../../src/lib/scheduled-scan.js";

export function context(queue, now = new Date()) {
  if (queue?.snapshot_kind !== "rolling" || scheduledArtifactImportBlockers(queue, { now }).length) {
    throw new Error("Missing or stale published snapshot.");
  }
  const state = planImport(sanitizeScheduledScanArtifact(queue), { records: [], pending: [], scanHistory: [], warnings: [] });
  const { proof, runtime, all, portable, upstream } = reviewViews(state.records, state.coverage, now);
  if (!proof || !runtime || !portable || !upstream) throw new Error("Missing authoritative scan evidence.");
  return { proof, runtime, records: all, batchId: queue.batch_id };
}

export function validate(raw, queue, env, now = new Date()) {
  if (raw.run !== env.GITHUB_RUN_ID || raw.attempt !== env.GITHUB_RUN_ATTEMPT
    || !readNativeEvidence(raw, context(queue, now), now)) throw new Error("Mismatched publication, scan or test run.");
}

if (import.meta.main) {
  if (process.env.GITHUB_REPOSITORY !== "iAnonymous3000/brave-nightly-tracker" || process.env.GITHUB_REF !== "refs/heads/main") {
    throw new Error("Publication is restricted to the personal main branch.");
  }
  const raw = JSON.parse(await readFile("results/native-evidence.json", "utf8"));
  const queue = JSON.parse(await readFile("scan/data/queue-snapshot.json", "utf8"));
  validate(raw, queue, process.env);
  await writeFile("scan/data/native-evidence.json", JSON.stringify(raw) + "\n");
}
