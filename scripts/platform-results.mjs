import { readPlatformReport, PLATFORM_ARCH } from "../src/lib/platform-report.js";
import { platformAsset } from "./platform-package.mjs";

export function validatePlatform(raw, asset, snapshot, run, now = new Date()) {
  const report = readPlatformReport(raw, asset.proof, snapshot.batch_id, now, snapshot.prs);
  if (!report || raw.schema !== 2 || report.platform !== asset.platform || report.sha256 !== asset.sha256
    || report.chromium !== asset.chromium_version || raw.run_id !== run.id || raw.attempt !== run.attempt) {
    throw new Error("Unverified desktop report. Check release, platform, batch and run identity.");
  }
  return report;
}

// Validate each artifact against its own official package and the immutable
// workflow identity. One failed job cannot authorize or conceal its sibling.
export async function validatePlatforms(snapshot, metadata, run, load, now = new Date()) {
  if (metadata.batch_id !== snapshot.batch_id) throw new Error("The scan has advanced since release lookup.");
  const accepted = [];
  const rejected = [];
  for (const platform of Object.keys(PLATFORM_ARCH)) {
    if (metadata.platforms[platform] !== "available") continue;
    try {
      const raw = await load(platform);
      const asset = platformAsset(snapshot, platform, metadata);
      const report = validatePlatform(raw, asset, snapshot, run, now);
      if (report.checks.some((row) => !row.generated && row.status === "inconclusive")) throw new Error();
      accepted.push(raw);
    } catch {
      rejected.push(platform);
    }
  }
  if (accepted.length > 1 && accepted[0].sha256 === accepted[1].sha256) throw new Error("Duplicate archive digest.");
  return { accepted, rejected };
}
