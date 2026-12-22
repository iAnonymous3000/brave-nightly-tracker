import { readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { runProbes } from "./runtime-browser.mjs";
import { snapshotRelease } from "../src/lib/nightly-release.js";
import { readRuntimeReport } from "../src/lib/availability.js";
import { buildQueueSnapshot } from "../src/lib/scheduled-scan.js";

const { values } = parseArgs({ options: { "state-file": { type: "string" }, metadata: { type: "string" } } });
const path = values["state-file"];
const raw = await readFile(path, "utf8");
const state = JSON.parse(raw);
const current = buildQueueSnapshot(state);
const release = snapshotRelease(current);
const asset = JSON.parse(await readFile(values.metadata, "utf8"));
const executable = resolve(process.env.RUNNER_TEMP, "nightly/package/opt/brave.com/brave-nightly/brave-browser-nightly");
if (process.env.GITHUB_REPOSITORY !== "iAnonymous3000/brave-nightly-tracker"
  || process.platform !== "linux" || process.arch !== "x64" || asset.executable !== executable
  || Object.entries(release).some(([key, value]) => asset[key] !== value)) {
  throw new Error("The verified Nightly package does not match this runner and snapshot.");
}

const results = await runProbes({ executable, version: release.version });
const runtime = {
  schema: 1, version: release.version, tag_sha: release.tag_sha, browser_sha: release.browser_sha,
  batch_id: current.batch_id, platform: "Linux", arch: "x64", profile: "fresh-en-US",
  run_id: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
  sha256: asset.sha256, checked_at: new Date().toISOString(), results,
};
const proof = current.prs.find((pr) => pr.build_evidence?.status === "included").build_evidence;
const report = readRuntimeReport(runtime, proof, current.batch_id);
if (!report) throw new Error("Runtime evidence failed validation.");
if (await readFile(path, "utf8") !== raw) throw new Error("Checkpoint changed during runtime verification.");
const temporary = path + ".runtime-" + process.pid;
await writeFile(temporary, JSON.stringify({ ...state, runtime_report: runtime }, null, 2) + "\n", { flag: "wx" });
await rename(temporary, path);
console.log(JSON.stringify(report));
if (report.checks.some((check) => check.status === "inconclusive")) {
  console.error("One or more runtime checks were inconclusive. Inspect the observations above.");
  process.exitCode = 2;
}
