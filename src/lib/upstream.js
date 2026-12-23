import { validSamples } from "./release-checks.js";
import { verifiedBuildEvidence } from "./editorial.js";
import { allTestPaths } from "./test-scope.js";
import { isTimestampString } from "./pr-evidence.js";

export const platforms = {
  android: "Android", ios: "iOS", linux: "Linux x64", mac: "macOS arm64",
  win64: "Windows x64", win32: "Windows x86", winArm: "Windows arm64",
};
const states = ["success", "failed", "pending", "skipped", "unknown"];
const sha = (value) => typeof value === "string" && /^[0-9a-f]{40}$/.test(value) && !/^0+$/.test(value);
const count = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

function validNames(list, total) {
  return Array.isArray(list) && list.length === Math.min(2, total)
    && list.every((name) => typeof name === "string" && /^[a-zA-Z0-9_ .:/()-]{1,110}$/.test(name));
}

// Both source checks finish before the browser report is signed off.
export function sameScanReport(raw, runtime) {
  return raw?.run_id === runtime?.run_id && raw?.attempt === runtime?.attempt
    && isTimestampString(raw?.checked_at) && isTimestampString(runtime?.checked_at)
    && Date.parse(raw.checked_at) <= Date.parse(runtime.checked_at) ? raw : null;
}

export function upstreamTargets(prs) {
  return prs.filter((row) => verifiedBuildEvidence(row)?.status === "included")
    .sort((a, b) => b.pr_number - a.pr_number).slice(0, 400);
}

// A platform build status belongs to the PR head. A matching blob belongs
// to the merged source and release. Neither is a per-test execution receipt.
export function readUpstreamReport(raw, snapshot, now = new Date()) {
  if (![1, 2].includes(raw?.schema) || !snapshot?.batch_id || raw.batch_id !== snapshot.batch_id
    || !Array.isArray(raw.results) || !Array.isArray(snapshot.prs)
    || !isTimestampString(raw.checked_at) || !Number.isFinite(now.getTime())
    || Date.parse(raw.checked_at) > now.getTime() || now.getTime() - Date.parse(raw.checked_at) > 36 * 3600000
    || typeof raw.run_id !== "string" || !/^[1-9]\d{0,19}$/.test(raw.run_id)
    || typeof raw.attempt !== "string" || !/^[1-9]\d{0,8}$/.test(raw.attempt)) return null;
  const targets = upstreamTargets(snapshot.prs);
  if (!targets.length || targets.length !== raw.results.length) return null;
  const results = [];
  for (const [i, pr] of targets.entries()) {
    const proof = verifiedBuildEvidence(pr);
    const item = raw.results[i];
    if (!item || item.pr !== pr.pr_number || item.merge !== proof.merge_sha || raw.version !== proof.version
      || raw.tag_sha !== proof.tag_sha || raw.browser_sha !== proof.browser_sha
      || Date.parse(raw.checked_at) < Date.parse(proof.checked_at)
      || !(item.head === null || sha(item.head)) || !item.jobs || Array.isArray(item.jobs)
      || typeof item.jobs !== "object" || (!item.head && Object.keys(item.jobs).length)
      || Object.entries(item.jobs).some(([key, value]) => !Object.hasOwn(platforms, key) || !states.includes(value))) return null;
    const paths = allTestPaths(pr, raw.schema);
    if (item.paths !== paths.length || !count(item.compared, item.paths) || !count(item.matched, item.compared)
      || !count(item.added, 100000) || (!item.matched && item.added)
      || !validNames(item.examples, item.added)
      || !count(item.retained ?? 0, 100000) || (item.retained && item.matched === item.compared)
      || !validNames(item.retainedExamples ?? [], item.retained ?? 0)) return null;
    if (raw.schema === 2 ? !validSamples(pr, item) : ("sources" in item || "dataChecks" in item)) return null;
    results.push(item);
  }
  const withJobs = results.filter((r) => Object.values(r.jobs).some((s) => s === "success" || s === "failed"));
  return {
    results, builds: withJobs.length, matched: results.filter((r) => r.matched).length,
    checkedAt: raw.checked_at, version: raw.version, tag: raw.tag_sha, browser: raw.browser_sha,
    runUrl: "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + raw.run_id + "/attempts/" + raw.attempt,
  };
}
