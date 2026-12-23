import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { scheduledArtifactImportBlockers, sanitizeScheduledScanArtifact } from "../src/lib/scheduled-scan.js";
import { planImport, reviewViews } from "../src/lib/review-queue.js";
import { buildMastodonDrafts } from "../src/lib/sharing.js";
import { upstreamHealth } from "./monitor-feed.mjs";
import { readVerificationHistory } from "../src/lib/verification-history.js";

// A separate publisher can re-run this gate immediately before sending.
// Never take approved text or URLs from an earlier draft file.
export function reviewDrafts(snapshot, history, now = new Date()) {
  if (snapshot?.snapshot_kind !== "rolling" || scheduledArtifactImportBlockers(snapshot, { now }).length) {
    throw new Error("A current, complete rolling snapshot is required.");
  }
  const plan = planImport(sanitizeScheduledScanArtifact(snapshot),
    { records: [], pending: [], scanHistory: [], warnings: [] });
  const views = reviewViews(plan.records, plan.coverage, now);
  const validated = readVerificationHistory(history, views.runtime ?? null, now);
  const ready = snapshot.runtime_report?.schema === 3 && validated
    && !validated.changes.some((change) => change.drop)
    && upstreamHealth(snapshot, now)?.status === "passed"
    && !views.runtime.checks.some((check) => check.status === "inconclusive");
  const drafts = ready ? buildMastodonDrafts(views, now).filter(({ text }) => [...text].length <= 500) : [];
  return { schema: 1, reviewOnly: true, batchId: snapshot.batch_id, checkedAt: views.runtime?.checkedAt ?? null,
    status: ready ? "review" : "hold", drafts };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    snapshot: { type: "string", default: "data/queue-snapshot.json" },
    history: { type: "string", default: "data/verification-history.json" },
    output: { type: "string" },
  } });
  const read = async (path) => JSON.parse(await readFile(path, "utf8"));
  const result = reviewDrafts(await read(values.snapshot), await read(values.history));
  const json = JSON.stringify(result, null, 2) + "\n";
  if (values.output) await writeFile(values.output, json, { flag: "wx" });
  else process.stdout.write(json);
  if (result.status === "hold") process.exitCode = 2;
}
