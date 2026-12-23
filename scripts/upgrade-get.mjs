// Only acquisition may use GitHub credentials. The previous snapshot and
// history are hints, never authorities for URLs, package identity or bytes.
import { execFileSync } from "node:child_process";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { verifyBuildEvidence } from "../src/lib/build-evidence.js";
import { fetchGitHubJson } from "../src/lib/github-client.js";
import { snapshotRelease } from "../src/lib/nightly-release.js";
import { isTimestampString } from "../src/lib/pr-evidence.js";
import { buildQueueSnapshot } from "../src/lib/scheduled-scan.js";
import { readVerificationHistory } from "../src/lib/verification-history.js";

const releases = "/repos/brave/brave-browser/releases";
const versionPattern = /^v(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/;
export function earlierVersion(from, to) {
  if (![from, to].every((v) => typeof v === "string" && versionPattern.test(v))) return false;
  const a = from.slice(1).split(".").map(Number);
  const b = to.slice(1).split(".").map(Number);
  const first = a.findIndex((part, i) => part !== b[i]);
  return first >= 0 && a[first] < b[first];
}

export function previousRelease(rows, current) {
  const candidates = rows.filter((r) => r?.draft === false && earlierVersion(r.tag_name, current.version)
    && r.name?.startsWith("Nightly " + r.tag_name + " ") && isTimestampString(r.published_at)
    && Date.parse(r.published_at) < Date.parse(current.published_at)
    && r.assets?.some((asset) => asset.state === "uploaded"
      && asset.name === "brave-browser-nightly_" + r.tag_name.slice(1) + "_amd64.deb"));
  return candidates.sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))[0];
}

// Re-run the normal browser manifest, core tag and merge ancestry checks
// against a single older release without ever changing the live checkpoint.
export async function previousState(state, previous, history, get) {
  const snapshot = buildQueueSnapshot(state);
  const current = snapshotRelease(snapshot);
  let hint;
  if (previous?.prs?.some((pr) => pr.build_evidence?.status === "included")) {
    const prior = snapshotRelease(previous);
    if (earlierVersion(prior.version, current.version)) hint = prior;
  }
  if (!hint && history) {
    const validated = readVerificationHistory(history);
    if (!validated) throw new Error("Invalid previous release history.");
    const scan = validated.scans.findLast((row) => earlierVersion(row.version, current.version));
    if (scan) hint = { version: scan.version, browser_sha: scan.browser, tag_sha: scan.tag };
  }
  const rows = hint ? [await get(releases + "/tags/" + hint.version)] : await get(releases + "?per_page=30");
  const chosen = previousRelease(rows, current);
  if (!chosen) throw new Error("No verifiable prior Linux Nightly.");
  const { checked } = await verifyBuildEvidence(snapshot, (endpoint, accept) =>
    endpoint === releases + "?per_page=10" ? [chosen] : get(endpoint, accept), { requireSource: true });
  const old = { ...state, records: state.records.map((pr) => ({ ...pr, ...checked.get(pr.pr_number) })) };
  const release = snapshotRelease(buildQueueSnapshot(old));
  if (release.version !== chosen.tag_name || (hint && Object.entries(hint).some(([key, value]) => release[key] !== value))) {
    throw new Error("The previous release no longer matches its recorded revision.");
  }
  return old;
}

async function acquire() {
  if (process.platform !== "linux" || process.arch !== "x64" || !process.env.GITHUB_TOKEN) {
    throw new Error("Linux acquisition with a read token is required.");
  }
  const { values } = parseArgs({ options: { "state-file": { type: "string" }, previous: { type: "string" } } });
  const temp = await realpath(process.env.RUNNER_TEMP);
  const read = async (path) => JSON.parse(await readFile(path, "utf8"));
  const history = await read(join(dirname(values.previous), "verification-history.json")).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  const state = await read(values["state-file"]);
  const previous = await read(values.previous);
  const token = process.env.GITHUB_TOKEN;
  const old = await previousState(state, previous, history, (endpoint, accept) =>
    fetchGitHubJson(endpoint, { token, accept, timeoutMs: 15_000, retryDelaysMs: [1000] }));
  const file = join(temp, "prior-state.json");
  await writeFile(file, JSON.stringify(old), { flag: "wx", mode: 0o600 });
  const metadata = execFileSync(process.execPath, [join(import.meta.dirname, "get-nightly.mjs"),
    "--state-file", file, "--directory", join(temp, "prior-nightly")], {
    timeout: 270_000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { RUNNER_TEMP: temp, GITHUB_TOKEN: token, PATH: "/usr/bin:/bin" },
  });
  await writeFile(join(temp, "prior-nightly.json"), metadata, { flag: "wx", mode: 0o600 });
  console.log("Verified earlier Linux Nightly", snapshotRelease(buildQueueSnapshot(old)).version);
}

if (import.meta.main) await acquire();
