import { execFileSync } from "node:child_process";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { verifyBuildEvidence } from "../src/lib/build-evidence.js";
import { fetchGitHubJson } from "../src/lib/github-client.js";
import { assertScheduledScanStateSafeToUpdate, buildQueueSnapshot } from "../src/lib/scheduled-scan.js";

const { values } = parseArgs({ options: {
  "state-file": { type: "string" },
  "require-source": { type: "boolean" },
  gh: { type: "boolean" },
} });
const path = values["state-file"];
if (!path) throw new Error("Usage: node scripts/verify-build.mjs --state-file <path> [--gh] [--require-source]");

const deadline = Date.now() + 120_000;
let requests = 0;
async function get(endpoint, accept = "application/vnd.github+json") {
  if (++requests > 44 || Date.now() >= deadline) throw new Error("Nightly verification request limit reached.");
  if (!values.gh) return fetchGitHubJson(endpoint, {
    token: process.env.GITHUB_TOKEN, accept, timeoutMs: 15_000, retryDelaysMs: [1000],
  });
  try {
    return JSON.parse(execFileSync("gh", ["api", "--hostname", "github.com", "-H", "Accept: " + accept, endpoint], {
      encoding: "utf8", timeout: 45000, maxBuffer: 32 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    }));
  } catch {
    throw new Error("GitHub request failed for " + endpoint.split("?")[0]);
  }
}

const original = await readFile(path, "utf8");
const state = JSON.parse(original);
const snapshot = buildQueueSnapshot(state);
const { checked, report } = await verifyBuildEvidence(snapshot, get, { requireSource: values["require-source"] });
if (report.warning) console.warn("::warning title=Nightly source verification::" + report.warning);
const records = state.records.map((row) => {
  const result = checked.get(row.pr_number);
  if (!result) return row;
  return { ...row, ...result };
});
const next = assertScheduledScanStateSafeToUpdate({ ...state, records });
const temp = path + ".tmp-" + process.pid;
await writeFile(temp, JSON.stringify(next, null, 2) + "\n", { flag: "wx" });
try {
  if (await readFile(path, "utf8") !== original) throw new Error("Scan state changed during verification.");
  await rename(temp, path);
} catch (error) {
  await unlink(temp);
  throw error;
}
console.log(JSON.stringify({ ...report, requests }));
