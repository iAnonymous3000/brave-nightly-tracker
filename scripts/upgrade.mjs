import { execFileSync } from "node:child_process";
import { lstat, readFile, realpath, writeFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkNightlyVersion, snapshotRelease } from "../src/lib/nightly-release.js";
import { isTimestampString } from "../src/lib/pr-evidence.js";
import { buildQueueSnapshot } from "../src/lib/scheduled-scan.js";
import { earlierVersion } from "./upgrade-get.mjs";

const digest = /^[a-f0-9]{64}$/;
const read = async (file) => JSON.parse(await readFile(file, "utf8"));

function identity(asset, snapshot) {
  const release = snapshotRelease(snapshot);
  if (Object.keys(release).some((key) => release[key] !== asset[key])
    || typeof asset.sha256 !== "string" || !digest.test(asset.sha256) || /^0+$/.test(asset.sha256)) {
    throw new Error("Upgrade package does not match verified release.");
  }
  checkNightlyVersion(asset.version_output, release.version);
  const { version, tag_sha, browser_sha, published_at } = release;
  return { version, tag_sha, browser_sha, published_at, sha256: asset.sha256 };
}

export function checkedPair(previous, current, older, newer, env, now = new Date()) {
  const from = identity(older, previous);
  const to = identity(newer, current);
  const report = current.runtime_report;
  if (!earlierVersion(from.version, to.version) || Date.parse(from.published_at) >= Date.parse(to.published_at)
    || ["sha256", "browser_sha", "tag_sha"].some((key) => from[key] === to[key])
    || !current.batch_id || report?.batch_id !== current.batch_id || report.platform !== "Linux" || report.arch !== "x64"
    || ["version", "tag_sha", "browser_sha", "sha256"].some((key) => report[key] !== to[key])
    || !isTimestampString(report.checked_at) || Date.parse(report.checked_at) < Date.parse(current.generated_at)
    || !Number.isFinite(now.getTime()) || Date.parse(report.checked_at) > now.getTime()
    || typeof report.run_id !== "string" || !/^[1-9]\d{0,19}$/.test(report.run_id) || report.run_id !== env.GITHUB_RUN_ID
    || typeof report.attempt !== "string" || !/^[1-9]\d{0,8}$/.test(report.attempt) || report.attempt !== env.GITHUB_RUN_ATTEMPT) {
    throw new Error("Need distinct, ordered builds and a matching current scan.");
  }
  return { batch_id: current.batch_id, run_id: report.run_id, attempt: report.attempt, from, to };
}

export function receipt(pair, { fresh, selected, restarted, upgraded }) {
  if (typeof fresh !== "boolean" || selected !== !fresh || restarted !== selected || upgraded !== selected) {
    throw new Error("No matching restart and upgrade result.");
  }
  return { schema: 1, ...pair, platform: "Linux", arch: "x64", check: "middle-click-close-tab",
    status: "passed", checked_at: new Date().toISOString(), observations: { fresh, selected, restarted, upgraded } };
}

async function packageInfo(temp, name) {
  const asset = await read(join(temp, name + ".json"));
  const expected = join(temp, name, "package/opt/brave.com/brave-nightly/brave-browser-nightly");
  if (asset.executable !== expected || await realpath(expected) !== expected || !(await lstat(expected)).isFile()) {
    throw new Error("Unexpected extracted Nightly executable.");
  }
  return asset;
}

function launchIsolated(stateFile, temp) {
  const { GITHUB_ACTIONS, GITHUB_REPOSITORY, RUNNER_ENVIRONMENT, DISPLAY, XAUTHORITY } = process.env;
  if (GITHUB_ACTIONS !== "true" || RUNNER_ENVIRONMENT !== "github-hosted"
    || GITHUB_REPOSITORY !== "iAnonymous3000/brave-nightly-tracker" || !/^:\d+$/.test(DISPLAY) || !XAUTHORITY) {
    throw new Error("Expected the personal repository and a private hosted display.");
  }
  // No shell, runner secrets or root browser. Unshare only the network and
  // drop privileges before starting Node. Chromium uses a local X socket.
  execFileSync("/usr/bin/sudo", ["-n", "/usr/bin/unshare", "--net",
    "/usr/bin/setpriv", "--reuid=" + process.getuid(), "--regid=" + process.getgid(), "--clear-groups", "--no-new-privs",
    "/usr/bin/env", "-i", "PATH=/usr/bin:/bin", "HOME=" + temp, "RUNNER_TEMP=" + temp,
    "DISPLAY=" + DISPLAY, "XAUTHORITY=" + XAUTHORITY, "GITHUB_RUN_ID=" + process.env.GITHUB_RUN_ID,
    "GITHUB_RUN_ATTEMPT=" + process.env.GITHUB_RUN_ATTEMPT,
    process.execPath, import.meta.filename, "--isolated", "--state-file", stateFile],
  { timeout: 160_000, stdio: "inherit", env: { PATH: "/usr/bin:/bin" } });
}

async function main() {
  const { values } = parseArgs({ options: { "state-file": { type: "string" }, isolated: { type: "boolean" } } });
  if (process.platform !== "linux" || process.arch !== "x64" || process.getuid() === 0
    || process.env.GITHUB_TOKEN || process.env.GH_TOKEN) throw new Error("Expected a credential-free Linux x64 runner.");
  const temp = await realpath(process.env.RUNNER_TEMP);
  const file = resolve(values["state-file"]);
  if (!values.isolated) return launchIsolated(file, temp);
  if (Object.keys(networkInterfaces()).some((iface) => iface !== "lo")) throw new Error("Unexpected network access.");
  const previous = buildQueueSnapshot(await read(join(temp, "prior-state.json")));
  const current = buildQueueSnapshot(await read(file));
  const older = await packageInfo(temp, "prior-nightly");
  const newer = await packageInfo(temp, "nightly");
  const pair = checkedPair(previous, current, older, newer, process.env);
  const { observeUpgrade } = await import("./upgrade-browser.mjs");
  const observed = await observeUpgrade(temp, older, newer);
  const result = receipt(pair, observed);
  await writeFile("data/upgrade-result.json", JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
  console.log("Middle-click-to-close-tabs preference survived restart and upgrade", pair.from.version, "→", pair.to.version);
}

if (import.meta.main) await main();
