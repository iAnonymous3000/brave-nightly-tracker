import { runtimeCases } from "../../src/lib/test-plan.js";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { androidNightlyAsset, verifiedPackage } from "../../src/lib/nightly-release.js";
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
const selected = runtimeCases(snapshot.prs, JSON.parse(await readFile("data/regression-cases.json", "utf8"))).filter((spec) => spec.platform === "Android").map((spec) => spec.id);
if (!selected.length) throw new Error("There are no eligible Android checks.");
const asset = await androidNightlyAsset(snapshot, { token: env.GITHUB_TOKEN });
const { version, sha256 } = asset;
await mkdir(directory, { mode: 0o700 });
await pipeline(verifiedPackage(asset),
  createWriteStream(join(directory, "nightly.apk"), { flags: "wx", mode: 0o600 }));
await writeFile(join(directory, "asset.json"), JSON.stringify({ version, sha256, selected,
  trialShredOnly: env.GITHUB_REF === "refs/heads/diagnostic/android-shred" && env.GITHUB_EVENT_NAME === "workflow_dispatch" }), { flag: "wx", mode: 0o600 });
console.log("Verified BraveMonox64.apk", version, sha256);
