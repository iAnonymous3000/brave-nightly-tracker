// Node-only release verification. The state selects a version. File paths,
// launch arguments, expected asset names and network destinations are fixed here.
import { createHash } from "node:crypto";
import { verifiedBuildEvidence } from "./editorial.js";

const releases = "https://github.com/brave/brave-browser/releases";
const api = "https://api.github.com/repos/brave/brave-browser/releases";

export function snapshotRelease(snapshot) {
  const proofs = snapshot.prs.map(verifiedBuildEvidence).filter(Boolean);
  const proof = proofs.find((entry) => entry.status === "included");
  if (!proof || !proof.release_platforms?.includes("Linux")
    || !proofs.every((entry) => entry.version === proof.version
      && entry.tag_sha === proof.tag_sha && entry.browser_sha === proof.browser_sha
      && entry.published_at === proof.published_at
      && entry.checked_at === proof.checked_at
      && Date.parse(entry.checked_at) >= Date.parse(snapshot.generated_at))) {
    throw new Error("A single verified Nightly source with Linux assets and included PRs is required.");
  }
  const { version, release_url, browser_sha, tag_sha, published_at } = proof;
  return { version, release_url, browser_sha, tag_sha, published_at };
}

export function linuxNightlyAsset(snapshot, options) {
  return nightlyAsset(snapshot, "Linux", options);
}

export function androidNightlyAsset(snapshot, options) {
  return nightlyAsset(snapshot, "Android", options);
}

async function nightlyAsset(snapshot, platform, { fetchImpl = fetch, token } = {}) {
  const proof = snapshotRelease(snapshot);
  if (!snapshot.prs.some((pr) => {
    const evidence = verifiedBuildEvidence(pr);
    return evidence?.status === "included" && evidence.release_platforms?.includes(platform);
  })) throw new Error("No verified " + platform + " release.");
  const { version, release_url, published_at } = proof;
  const headers = { Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetchImpl(api + "/tags/" + version, {
    headers, redirect: "error", signal: AbortSignal.timeout(30_000),
  });
  if (response.status !== 200) throw new Error("Nightly release metadata is unavailable.");
  const release = await response.json();
  if (release.draft !== false || release.tag_name !== version || release.html_url !== release_url
    || release.published_at !== published_at || !Array.isArray(release.assets)
    || typeof release.name !== "string" || !release.name.startsWith("Nightly " + version + " ")) {
    throw new Error("Release metadata does not match the checked Nightly.");
  }
  const name = platform === "Android" ? "BraveMonox64.apk" : "brave-browser-nightly_" + version.slice(1) + "_amd64.deb";
  const url = releases + "/download/" + version + "/" + name;
  const matches = release.assets.filter((item) => item.name === name);
  const [asset] = matches;
  if (matches.length !== 1 || asset.browser_download_url !== url || asset.state !== "uploaded"
    || !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > 512 * 1024 * 1024
    || typeof asset.digest !== "string" || !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) {
    throw new Error("Missing or invalid " + platform + " x64 Nightly asset or SHA-256.");
  }
  return { ...proof, asset_url: url, sha256: asset.digest.slice(7), size: asset.size };
}

export async function* verifiedPackage(asset, fetchImpl = fetch) {
  const signal = AbortSignal.timeout(180_000);
  // Never forward API credentials to GitHub downloads or their signed CDNs.
  const response = await fetchImpl(asset.asset_url, { redirect: "manual", signal });
  const location = response.headers.get("location");
  await response.body?.cancel();
  if (response.status !== 302 || !location) throw new Error("Missing GitHub release redirect.");
  const target = new URL(location);
  if (target.origin !== "https://release-assets.githubusercontent.com" || target.username || target.password
    || !target.pathname.startsWith("/github-production-release-asset/110178895/")) {
    throw new Error("Unexpected GitHub release asset host or repository.");
  }
  const download = await fetchImpl(target, { redirect: "error", signal });
  if (download.status !== 200 || !download.body) throw new Error("Nightly package download failed.");
  let total = 0;
  const hash = createHash("sha256");
  for await (const bytes of download.body) {
    total += bytes.length;
    if (total > asset.size) throw new Error("Nightly package exceeds the declared size.");
    hash.update(bytes);
    yield bytes;
  }
  if (total !== asset.size || hash.digest("hex") !== asset.sha256) {
    throw new Error("Nightly package size or SHA-256 mismatch.");
  }
}

export function checkNightlyVersion(output, version) {
  const match = /^Brave Browser Nightly (?:\d+\.)?(\d+\.\d+\.\d+) nightly$/i.exec(output);
  if (!match || "v" + match[1] !== version) throw new Error("Extracted Nightly version mismatch.");
}
