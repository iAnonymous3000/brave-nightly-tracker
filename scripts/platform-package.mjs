import { execFileSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { snapshotRelease, verifiedPackage } from "../src/lib/nightly-release.js";
import { verifiedBuildEvidence } from "../src/lib/editorial.js";
import { PLATFORM_ARCH } from "../src/lib/platform-report.js";

const github = "https://github.com/brave/brave-browser/releases/download/";
const api = "https://api.github.com/repos/brave/brave-browser/releases/tags/";
const targets = {
  macOS: { archive: "darwin-arm64", executable: "Brave Browser Nightly.app/Contents/MacOS/Brave Browser Nightly" },
  Windows: { archive: "win32-x64", executable: "brave.exe" },
};

// Only the metadata job gets an ephemeral read-only workflow token.
// Pass fixed public fields to both consumers. No API headers, signed URLs,
// runner credentials or unreviewed asset paths go into the job output.
export async function fetchPlatformMetadata(snapshot, token, fetchImpl = fetch) {
  if (!token) throw new Error("Missing release lookup credential.");
  const { version } = snapshotRelease(snapshot);
  const response = await fetchImpl(api + version, {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" },
    redirect: "error", signal: AbortSignal.timeout(30_000),
  });
  if (response.status !== 200) throw new Error("Public release metadata unavailable. HTTP " + response.status);
  const data = await response.json();
  const assets = Object.keys(targets).map((platform) => {
    const asset = platformAsset(snapshot, platform, data);
    return {
      name: asset.asset_url.split("/").at(-1), browser_download_url: asset.asset_url, state: "uploaded",
      size: asset.size, digest: "sha256:" + asset.sha256,
    };
  });
  return {
    batch_id: snapshot.batch_id, draft: false, name: data.name.trim(), tag_name: version,
    html_url: data.html_url, published_at: data.published_at, assets,
  };
}

// Both the test and the publication job independently recheck this metadata
// against a fresh scan-data checkout, including the exact package URLs.
export function platformAsset(snapshot, platform, data) {
  const release = snapshotRelease(snapshot);
  const proof = snapshot.prs.map(verifiedBuildEvidence).find((proof) =>
    proof?.status === "included" && proof.release_platforms?.includes(platform));
  if (!Object.hasOwn(targets, platform) || !proof) throw new Error("No included merge on this platform.");
  const { version, release_url, published_at } = release;
  const match = /^Nightly (v\d+\.\d+\.\d+) \(Chromium (\d+\.\d+\.\d+\.\d+)\)$/.exec(data.name?.trim());
  if (data.draft !== false || data.tag_name !== version || data.html_url !== release_url
    || data.published_at !== published_at || match?.[1] !== version || !Array.isArray(data.assets)) {
    throw new Error("The public Nightly does not match the scan checkpoint.");
  }
  const name = "brave-" + version + "-" + targets[platform].archive + ".zip";
  const url = github + version + "/" + name;
  const matches = data.assets.filter((entry) => entry.name === name);
  const [item] = matches;
  if (matches.length !== 1 || item.browser_download_url !== url || item.state !== "uploaded"
    || !Number.isSafeInteger(item.size) || item.size < 1 || item.size > 512 * 1024 * 1024
    || typeof item.digest !== "string" || !/^sha256:(?!0+$)[a-f0-9]{64}$/.test(item.digest)) {
    throw new Error("Missing or ambiguous desktop archive or digest.");
  }
  return { version, platform, proof, chromium_version: match[2], asset_url: url, size: item.size, sha256: item.digest.slice(7) };
}

export async function extractPlatformAsset(directory, asset) {
  const platform = { win32: "Windows", darwin: "macOS" }[process.platform];
  if (!platform || platform !== asset.platform || process.arch !== PLATFORM_ARCH[platform]) throw new Error("Unsupported host.");
  const archive = join(directory, "nightly.zip");
  await pipeline(verifiedPackage(asset), createWriteStream(archive, { flags: "wx", mode: 0o600 }));
  const windows = platform === "Windows";
  const root = windows ? join(directory, "BraveSoftware", "Brave-Browser-Nightly", "Application") : join(directory, "app");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const env = windows
    ? { SystemRoot: process.env.SystemRoot, TEMP: directory, TMP: directory }
    : { HOME: directory, PATH: "/usr/bin:/bin", TMPDIR: directory };
  const program = windows ? join(env.SystemRoot, "System32", "tar.exe") : "/usr/bin/ditto";
  const args = windows ? ["-xf", archive, "-C", root] : ["-x", "-k", archive, root];
  execFileSync(program, args, { cwd: directory, timeout: 120000, stdio: "ignore", env });
  const programPath = join(root, targets[platform].executable);
  if (await realpath(programPath) !== programPath || !(await lstat(programPath)).isFile()) {
    throw new Error("Unexpected executable in desktop archive.");
  }
  return programPath;
}
