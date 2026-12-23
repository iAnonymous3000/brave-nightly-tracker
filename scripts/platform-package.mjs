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
  macOS: { runner: "macos-15", archive: () => "Brave-Browser-Nightly-arm64.pkg", executable: "Brave Browser Nightly.app/Contents/MacOS/Brave Browser Nightly" },
  Windows: { runner: "windows-2025", archive: (version) => "brave-" + version + "-win32-x64.zip", executable: "brave.exe" },
};

function checkRelease(release, data) {
  const match = /^Nightly (v\d+\.\d+\.\d+) \(Chromium (\d+\.\d+\.\d+\.\d+)\)$/.exec(data.name?.trim());
  if (data.draft !== false || data.tag_name !== release.version || data.html_url !== release.release_url
    || data.published_at !== release.published_at || match?.[1] !== release.version || !Array.isArray(data.assets)) {
    throw new Error("The public Nightly does not match the scan checkpoint.");
  }
  return match[2];
}

function included(snapshot, platform) {
  return snapshot.prs.map(verifiedBuildEvidence).find((proof) =>
    proof?.status === "included" && proof.release_platforms?.includes(platform));
}

// Only locally defined runners can enter the matrix. An invalid package must
// still fail its own job. Missing platforms do not consume a runner.
export function platformMatrix(metadata) {
  return Object.keys(targets).filter((platform) => ["available", "invalid"].includes(metadata.platforms[platform]))
    .map((platform) => ({ platform, os: targets[platform].runner }));
}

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
  checkRelease(snapshotRelease(snapshot), data);
  const platforms = {};
  const assets = [];
  for (const [platform, target] of Object.entries(targets)) {
    const name = target.archive(version);
    if (!data.assets.some((item) => item?.name === name)) {
      platforms[platform] = "unavailable";
      continue;
    }
    // A later upload cannot retroactively extend the publication's platform
    // evidence. The next scan will bind it to a verified checkpoint.
    if (!included(snapshot, platform)) {
      platforms[platform] = "awaiting-scan";
      continue;
    }
    try {
      const asset = platformAsset(snapshot, platform, data);
      assets.push({ name, browser_download_url: asset.asset_url, state: "uploaded",
        size: asset.size, digest: "sha256:" + asset.sha256 });
      platforms[platform] = "available";
    } catch {
      platforms[platform] = "invalid";
    }
  }
  if (assets.length > 1 && assets[0].digest === assets[1].digest) throw new Error("Duplicate archive digest.");
  return {
    batch_id: snapshot.batch_id, platforms, draft: false, name: data.name.trim(), tag_name: version,
    html_url: data.html_url, published_at: data.published_at, assets,
  };
}

// Both the test and the publication job independently recheck this metadata
// against a fresh scan-data checkout, including the exact package URLs.
export function platformAsset(snapshot, platform, data) {
  const release = snapshotRelease(snapshot);
  const proof = included(snapshot, platform);
  if (!Object.hasOwn(targets, platform) || !proof) throw new Error("No included merge on this platform.");
  const { version } = release;
  const chromium_version = checkRelease(release, data);
  const name = targets[platform].archive(version);
  const url = github + version + "/" + name;
  const matches = data.assets.filter((entry) => entry?.name === name);
  const [item] = matches;
  if (matches.length !== 1 || item.browser_download_url !== url || item.state !== "uploaded"
    || !Number.isSafeInteger(item.size) || item.size < 1 || item.size > 512 * 1024 * 1024
    || typeof item.digest !== "string" || !/^sha256:(?!0+$)[a-f0-9]{64}$/.test(item.digest)) {
    throw new Error("Missing or ambiguous desktop archive or digest.");
  }
  return { version, platform, proof, chromium_version, asset_url: url, size: item.size, sha256: item.digest.slice(7) };
}

export async function extractPlatformAsset(directory, asset) {
  const platform = { win32: "Windows", darwin: "macOS" }[process.platform];
  if (!platform || platform !== asset.platform || process.arch !== PLATFORM_ARCH[platform]) throw new Error("Unsupported host.");
  const windows = platform === "Windows";
  const archive = join(directory, windows ? "nightly.zip" : "nightly.pkg");
  await pipeline(verifiedPackage(asset), createWriteStream(archive, { flags: "wx", mode: 0o600 }));
  const options = { cwd: directory, timeout: 120000, stdio: "ignore" };
  const candidates = [];
  if (windows) {
    const root = join(directory, "BraveSoftware", "Brave-Browser-Nightly", "Application");
    await mkdir(root, { recursive: true, mode: 0o700 });
    const env = { SystemRoot: process.env.SystemRoot, TEMP: directory, TMP: directory };
    execFileSync(join(env.SystemRoot, "System32", "tar.exe"), ["-xf", archive, "-C", root], { ...options, env });
    candidates.push(join(root, targets.Windows.executable));
  } else {
    // The developer ZIP can lack the Nightly channel identifier. Expand the
    // distribution payload without installing or invoking any package scripts.
    const root = join(directory, "expanded");
    const env = { HOME: directory, PATH: "/usr/bin:/bin", TMPDIR: directory };
    execFileSync("/usr/sbin/pkgutil", ["--expand-full", archive, root], { ...options, env });
    const payload = join(root, "BraveBrowserNightly.pkg", "Payload");
    candidates.push(join(payload, targets.macOS.executable), join(payload, "Applications", targets.macOS.executable));
  }
  const matches = [];
  for (const path of candidates) {
    if (await realpath(path).catch(() => null) === path && (await lstat(path)).isFile()) matches.push(path);
  }
  if (matches.length !== 1) throw new Error("Unexpected executable in desktop archive.");
  return matches[0];
}
