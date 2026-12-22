import { readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { runProbes } from "./runtime-browser.mjs";
import { snapshotRelease } from "../src/lib/nightly-release.js";
import { buildTestPlan, testBinding } from "../src/lib/test-plan.js";
import { PROBES, readRuntimeReport, validObservation } from "../src/lib/availability.js";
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

const cases = buildTestPlan(current.prs);
const desktop = cases.filter((spec) => spec.platform === "Linux");
const observed = await runProbes({ executable, version: release.version }, [...PROBES, ...desktop]);
const results = observed.slice(0, PROBES.length);
let android = null;
const mobile = cases.filter((spec) => spec.platform === "Android");
if (mobile.length) {
  try {
    const directory = resolve(process.env.RUNNER_TEMP, "android");
    const asset = JSON.parse(await readFile(resolve(directory, "asset.json"), "utf8"));
    const device = JSON.parse(await readFile(resolve(directory, "results.json"), "utf8"));
    if (asset.version !== release.version || device.version !== release.version || device.sha256 !== asset.sha256
      || !/^[a-f0-9]{64}$/.test(asset.sha256) || /^0+$/.test(asset.sha256)
      || !Array.isArray(asset.selected) || asset.selected.length !== mobile.length
      || !Array.isArray(device.results) || device.results.length !== mobile.length
      || mobile.some((spec, index) => asset.selected[index] !== spec.id
        || !validObservation(spec, device.results.find((result) => result?.id === spec.id)))) {
      throw new Error("Different Android build or duplicate result.");
    }
    android = { version: asset.version, sha256: asset.sha256, api: 35, arch: "x86_64" };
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
    binding: testBinding(spec),
  };
});
const runtime = {
  schema: 2, generated, android, version: release.version, tag_sha: release.tag_sha, browser_sha: release.browser_sha,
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
