import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildQueueSnapshot } from "../src/lib/scheduled-scan.js";
import { readPlatformReport, PLATFORM_ARCH } from "../src/lib/platform-report.js";
import { extractPlatformAsset, fetchPlatformMetadata, platformAsset } from "./platform-package.mjs";

const { GITHUB_REPOSITORY, RUNNER_ENVIRONMENT, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_REF } = process.env;
const state = "scan/data/scheduled-scan-state.json";

function validate(raw, asset, snapshot) {
  const report = readPlatformReport(raw, asset.proof, snapshot.batch_id, new Date(), snapshot.prs);
  if (!report || raw.schema !== 2 || report.platform !== asset.platform || report.sha256 !== asset.sha256
    || report.chromium !== asset.chromium_version || raw.run_id !== GITHUB_RUN_ID || raw.attempt !== GITHUB_RUN_ATTEMPT) {
    throw new Error("Unverified desktop report. Check release, platform, batch and run identity.");
  }
  return report;
}

async function check(snapshot, metadata) {
  const platform = { win32: "Windows", darwin: "macOS" }[process.platform];
  if (!platform || process.arch !== PLATFORM_ARCH[platform]) throw new Error("Wrong runner for desktop checks.");
  const asset = platformAsset(snapshot, platform, metadata);
  const directory = await mkdtemp(join(await realpath(process.env.RUNNER_TEMP), "desktop-nightly-"));
  try {
    const executable = await extractPlatformAsset(directory, asset);
    const { runPlatformProbes } = await import("./platform-browser.mjs");
    const results = await runPlatformProbes({ directory, executable, asset, prs: snapshot.prs });
    const raw = {
      schema: 2, platform, arch: process.arch, batch_id: snapshot.batch_id, version: asset.version,
      tag_sha: asset.proof.tag_sha, browser_sha: asset.proof.browser_sha, chromium_version: asset.chromium_version,
      checked_at: new Date().toISOString(), run_id: GITHUB_RUN_ID, attempt: GITHUB_RUN_ATTEMPT,
      sha256: asset.sha256, results,
    };
    const report = validate(raw, asset, snapshot);
    await writeFile("platform-report.json", JSON.stringify(raw, null, 2) + "\n", { flag: "wx" });
    // A new candidate can legitimately lack a visible control on one OS.
    // Preserve that uncertainty without suppressing the permanent checks.
    if (report.checks.some((row) => !row.generated && row.status === "inconclusive")) process.exitCode = 2;
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 4 });
  }
}

// The publication job runs the validator from the workflow revision without
// npm packages. Compare against a fresh scan-data checkout and the read-only release lookup.
// Never execute files or copy arbitrary artifact contents into the data branch.
async function collect(snapshot, metadata) {
  if (GITHUB_REF !== "refs/heads/main") throw new Error("Publication is restricted to main.");
  const output = [];
  for (const platform of Object.keys(PLATFORM_ARCH)) {
    const source = join("incoming", "platform-checks-" + platform, "platform-report.json");
    const raw = JSON.parse(await readFile(source, "utf8"));
    const report = validate(raw, platformAsset(snapshot, platform, metadata), snapshot);
    if (report.checks.some((row) => !row.generated && row.status === "inconclusive")) throw new Error("Incomplete platform run.");
    output.push(raw);
  }
  if (output[0].sha256 === output[1].sha256) throw new Error("Duplicate archive digest.");
  await mkdir("scan/data/platforms", { recursive: true });
  for (const raw of output) {
    await writeFile("scan/data/platforms/" + raw.platform + ".json", JSON.stringify(raw, null, 2) + "\n");
  }
}

if (GITHUB_REPOSITORY !== "iAnonymous3000/brave-nightly-tracker" || RUNNER_ENVIRONMENT !== "github-hosted") {
  throw new Error("Use the project's hosted platform workflow.");
}
const snapshot = buildQueueSnapshot(JSON.parse(await readFile(state, "utf8")));
if (process.argv[2] === "resolve") {
  const metadata = await fetchPlatformMetadata(snapshot, process.env.GITHUB_TOKEN);
  await appendFile(process.env.GITHUB_OUTPUT, "metadata=" + JSON.stringify(metadata) + "\n");
} else {
  const metadata = JSON.parse(process.env.PLATFORM_METADATA);
  if (metadata.batch_id !== snapshot.batch_id) throw new Error("The scan has advanced since release lookup.");
  if (process.argv[2] === "collect") await collect(snapshot, metadata);
  else if (process.argv[2] === "check") await check(snapshot, metadata);
  else throw new Error("Expected resolve, check or collect.");
}
