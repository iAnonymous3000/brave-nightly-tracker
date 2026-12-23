import { appendFile, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { readAndroidReport } from "./android/results.mjs";
import { buildQueueSnapshot } from "../src/lib/scheduled-scan.js";
import { buildTestPlan } from "../src/lib/test-plan.js";
import { portablePlan } from "../src/lib/portable.js";
import { PROBES } from "../src/lib/availability.js";
import { reviewViews } from "../src/lib/review-queue.js";

const { values } = parseArgs({ options: {
  "check-android": { type: "string" }, "state-file": { type: "string" }, snapshot: { type: "string" }, output: { type: "string" },
} });
if (Boolean(values.snapshot) === Boolean(values["state-file"])) {
  throw new Error("Pass one snapshot or scheduled scan state file.");
}
const source = JSON.parse(await readFile(values.snapshot || values["state-file"], "utf8"));
const snapshot = values.snapshot ? source : buildQueueSnapshot(source);
const generated = buildTestPlan(snapshot.prs);
const planned = [...PROBES, ...generated];
const views = reviewViews(snapshot.prs, {
  ids: snapshot.prs.map((pr) => pr.pr_number), publishedAt: snapshot.generated_at,
  upstream: snapshot.upstream_report, portable: snapshot.portable_report,
  runtime: snapshot.runtime_report, batchId: snapshot.batch_id,
});
const plan = {
  batch_id: snapshot.batch_id, version: views.proof?.version ?? null,
  generated, components: portablePlan(snapshot.prs), remaining: views.all.filter((pr) => pr.availability?.status === "untested"
    && !planned.some((spec) => spec.merges[pr.pr_number] === pr.merge_commit_sha)).map((pr) => ({
    pr: pr.pr_number, group: pr.availability.group, blocker: pr.availability.blocker, next: pr.availability.blocker.next, changed_tests: pr.availability.testPaths,
  })),
};
const json = JSON.stringify(plan, null, 2) + "\n";
if (values["check-android"]) {
  const specs = generated.filter((spec) => spec.platform === "Android");
  const report = await readAndroidReport(values["check-android"], plan.version, specs);
  if (report.inconclusive.length) {
    throw new Error("Inconclusive Android checks: " + report.inconclusive.map((spec) => spec.id).join(", "));
  }
  console.log("Checked", specs.length, "Android observations.");
} else if (values.output) {
  await writeFile(values.output, json, { flag: "wx" });
  console.log("Generated", generated.length, "test cases.", plan.remaining.length, "merges need other tests.");
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, `android=${generated.some((spec) => spec.platform === "Android")}\n`);
  }
} else {
  process.stdout.write(json);
}
