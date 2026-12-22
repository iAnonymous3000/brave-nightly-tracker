import { buildTestPlan } from "../../src/lib/test-plan.js";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { snapshotRelease, verifiedPackage } from "../../src/lib/nightly-release.js";
import { buildQueueSnapshot } from "../../src/lib/scheduled-scan.js";

const { values } = parseArgs({ options: { "state-file": { type: "string" }, directory: { type: "string" } } });
const env = process.env;
if (env.GITHUB_ACTIONS !== "true" || env.RUNNER_ENVIRONMENT !== "github-hosted"
  || env.GITHUB_REPOSITORY?.toLowerCase() !== "ianonymous3000/brave-nightly-tracker"
  || process.platform !== "linux" || process.arch !== "x64") {
  throw new Error("Use the personal tracker's hosted Linux x64 workflow.");
}
const directory = resolve(values.directory);
if (dirname(directory) !== await realpath(env.RUNNER_TEMP)) throw new Error("Expected a fresh runner temp directory.");
const state = JSON.parse(await readFile(values["state-file"], "utf8"));
const snapshot = buildQueueSnapshot(state);
const proof = snapshotRelease(snapshot);
const selected = buildTestPlan(snapshot.prs).filter((spec) => spec.platform === "Android").map((spec) => spec.id);
if (!selected.length) throw new Error("There are no eligible Android checks.");
const { version } = proof;
if (!snapshot.prs.some((pr) => pr.build_evidence?.status === "included"
  && pr.build_evidence?.release_platforms?.includes("Android"))) throw new Error("No verified Android release.");
const headers = { Accept: "application/vnd.github+json" };
if (env.GITHUB_TOKEN) headers.Authorization = "Bearer " + env.GITHUB_TOKEN;
const reply = await fetch("https://api.github.com/repos/brave/brave-browser/releases/tags/" + version, {
  headers, redirect: "error", signal: AbortSignal.timeout(30_000),
});
if (reply.status !== 200) throw new Error("Nightly release unavailable.");
const release = await reply.json();
if (release.draft !== false || release.tag_name !== version || release.html_url !== proof.release_url
  || release.published_at !== proof.published_at || !release.name?.startsWith("Nightly " + version + " ")) {
  throw new Error("Release metadata differs from the verified Nightly source.");
}
const assets = release.assets.filter((asset) => asset.name === "BraveMonox64.apk");
const [asset] = assets;
const url = "https://github.com/brave/brave-browser/releases/download/" + version + "/BraveMonox64.apk";
if (assets.length !== 1 || asset.browser_download_url !== url || asset.state !== "uploaded"
  || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > 512 * 1024 * 1024
  || !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) throw new Error("Invalid Android Nightly asset or checksum.");
const sha256 = asset.digest.slice(7);
await mkdir(directory, { mode: 0o700 });
await pipeline(verifiedPackage({ asset_url: url, size: asset.size, sha256 }),
  createWriteStream(join(directory, "nightly.apk"), { flags: "wx", mode: 0o600 }));
await writeFile(join(directory, "asset.json"), JSON.stringify({ version, sha256, selected }), { flag: "wx", mode: 0o600 });
console.log("Verified BraveMonox64.apk", version, sha256);
