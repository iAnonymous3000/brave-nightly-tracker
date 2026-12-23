import { readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { runProbes } from "./runtime-browser.mjs";
import { snapshotRelease } from "../src/lib/nightly-release.js";
import { assertionBinding, caseBatches, runtimeCases } from "../src/lib/test-plan.js";
import { readAndroidReport } from "./android/results.mjs";
import { PROBES, readRuntimeReport } from "../src/lib/availability.js";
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

const retained = JSON.parse(await readFile("data/regression-cases.json", "utf8"));
const cases = runtimeCases(current.prs, retained);
const desktop = cases.filter((spec) => spec.platform === "Linux");
const chromium = new Set();
const observed = [];
const batches = caseBatches([...PROBES, ...desktop]);
for (const [index, batch] of batches.entries()) {
  console.log("Browser batch", index + 1, "of", batches.length, "checks", batch.length);
  observed.push(...await runProbes({ executable, version: release.version, onChromium: (v) => chromium.add(v) }, batch));
}
const results = observed.slice(0, PROBES.length).map((result, i) => ({ ...result, binding: assertionBinding(PROBES[i]) }));
let android = null;
const mobile = cases.filter((spec) => spec.platform === "Android");
if (mobile.length) {
  try {
    const directory = resolve(process.env.RUNNER_TEMP, "android");
    const device = await readAndroidReport(directory, release.version, mobile);
    android = device.metadata;
    observed.push(...device.results);
  } catch {
    console.error("No matching offline Android report. Android checks are inconclusive.");
  }
}
const generated = cases.map((spec) => {
  const result = observed.find((item) => item.id === spec.id);
  return {
    ...(result ?? { id: spec.id, baseline: "inconclusive", enabled: null,
      flag_id: spec.flagId ?? null, positive: spec.flag ? "inconclusive" : null, negative: spec.flag ? "inconclusive" : null }),
    binding: assertionBinding(spec),
  };
});
const runtime = {
  ...(chromium.size === 1 ? { chromium_version: [...chromium][0] } : {}),
  schema: 3, retained, generated, android, version: release.version, tag_sha: release.tag_sha, browser_sha: release.browser_sha,
  batch_id: current.batch_id, platform: "Linux", arch: "x64", profile: "fresh-en-US",
  run_id: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
  sha256: asset.sha256, checked_at: new Date().toISOString(), results,
};
const proof = current.prs.find((pr) => pr.build_evidence?.status === "included").build_evidence;
const report = readRuntimeReport(runtime, proof, current.batch_id, new Date(), current.prs);
if (!report) throw new Error("Runtime evidence failed validation.");
if (await readFile(path, "utf8") !== raw) throw new Error("Checkpoint changed during runtime verification.");
const temporary = path + ".runtime-" + process.pid;
await writeFile(temporary, JSON.stringify({ ...state, runtime_report: runtime }, null, 2) + "\n", { flag: "wx" });
await rename(temporary, path);
console.log("Checked", cases.length, "generated cases for", cases.reduce((n, spec) => n + Object.keys(spec.merges).length, 0), "merges.");
for (const check of report.checks) console.log("Result", check.platform, check.id, check.status);
const desktopTrial = process.env.GITHUB_REF !== "refs/heads/main" && process.env.DESKTOP_TRIAL === "1";
if (report.checks.some((check) => check.status === "inconclusive" && (!desktopTrial || check.platform === "Linux"))) {
  console.error("One or more runtime checks were inconclusive. Inspect the observations above.");
  process.exitCode = 2;
}
