import { execFileSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { checkNightlyVersion, linuxNightlyAsset, verifiedPackage } from "../src/lib/nightly-release.js";
import { buildQueueSnapshot } from "../src/lib/scheduled-scan.js";

const { values } = parseArgs({ options: { "state-file": { type: "string" }, directory: { type: "string" } } });
if (!values["state-file"] || !values.directory) {
  throw new Error("Usage: node scripts/get-nightly.mjs --state-file <path> --directory <new runner temp directory>");
}
if (process.platform !== "linux" || process.arch !== "x64") throw new Error("Linux amd64 runner required.");
const directory = resolve(values.directory);
const temp = await realpath(process.env.RUNNER_TEMP || tmpdir());
if (dirname(directory) !== temp) throw new Error("Use a fresh directory directly under the runner temp directory.");
const state = JSON.parse(await readFile(values["state-file"], "utf8"));
const asset = await linuxNightlyAsset(buildQueueSnapshot(state), { token: process.env.GITHUB_TOKEN });
await mkdir(directory, { mode: 0o700 });
const file = join(directory, "nightly.deb");
await pipeline(verifiedPackage(asset), createWriteStream(file, { flags: "wx", mode: 0o600 }));

// Launch through the official wrapper so that Brave sets its Nightly channel.
// No system installation, maintainer scripts or inherited credentials.
function run(program, args) {
  return execFileSync(program, args, {
    cwd: directory, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "pipe"],
    env: { HOME: directory, PATH: "/usr/bin:/bin", LANG: "C" },
  }).trim();
}
const deb = "/usr/bin/dpkg-deb";
if (run(deb, ["-f", file, "Package"]) !== "brave-browser-nightly"
  || run(deb, ["-f", file, "Architecture"]) !== "amd64"
  || run(deb, ["-f", file, "Version"]) !== asset.version.slice(1)) {
  throw new Error("Unexpected Debian package identity, architecture or version.");
}
const root = join(directory, "package");
run(deb, ["-x", file, root]);
const executable = join(root, "opt/brave.com/brave-nightly/brave-browser-nightly");
if (await realpath(executable) !== executable || !(await lstat(executable)).isFile()) {
  throw new Error("Expected a regular Nightly executable in the extracted package.");
}
const version_output = run(executable, ["--version"]);
console.error("Extracted version:", JSON.stringify(version_output.slice(0, 120)));
checkNightlyVersion(version_output, asset.version);
console.log(JSON.stringify({ ...asset, executable, version_output }));
