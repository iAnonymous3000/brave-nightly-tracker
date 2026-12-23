import { hasRevert, verifiedBuildEvidence } from "./editorial.js";
import { isTimestampString } from "./pr-evidence.js";

// Supplemental observations never populate the main availability or sharing
// columns. A named method in a reduced harness is a different observation.
export const evidenceLabels = {
  linux: "Linux Nightly",
  gtest: "Isolated GoogleTest",
  junit: "Isolated JUnit",
  xctest: "Isolated XCTest",
  swift: "Adapted Swift checks",
  wallet: "Wallet component",
  date: "Permission timestamp",
  panel: "Wallet panel component",
  adhelper: "Ads event handling",
  views: "Desktop components",
  routing: "Downloads component",
  android: "Android component",
  source: "Release source",
};
export const runnerNames = {
  conversions: "Ads conversion ordering",
  services: "Shields and PDF callbacks",
  formats: "Wallet data formats",
  recap: "iOS Recap routing",
  account: "Account responses and lifecycle",
  policy: "Ads subscriptions",
  panel: "Wallet panel and lookup",
  views: "Desktop components", alias: "Interface filename",
  navigation: "Proxy and PSST callbacks", address: "Wallet address formats",
  adhelper: "Ads event handling", routing: "Downloads component", android: "Android component",

  menu: "Selection menus", cleanup: "Storage cleanup",
  profile: "Profile migration", client: "VPN client", renderer: "Order extraction", values: "Wallet conversion",
  core: "C++ components", ads: "Brave Ads", jvm: "Android JUnit", swift: "Swift",
  wallet: "Wallet", source: "source checks", desktop: "Linux Nightly",
};
export const concerns = {
  swift: "The Swift checks could not confirm the expected result.",
  source: "The release source did not match a reviewed assertion.",
  missing: "A required source file could not be verified.",
  inconclusive: "A browser check was inconclusive.",
  unobserved: "The expected browser behavior was not observed.",
};
export const googleTestRunners = [
  "core", "ads", "renderer", "client", "values", "profile", "menu", "cleanup",
  "conversions", "services", "formats", "recap", "account", "policy", "panel", "navigation", "address", "alias",
];
const suites = {
  linux: ["desktop"], gtest: googleTestRunners, junit: ["jvm"], xctest: ["swift"],
  views: ["views"], adhelper: ["adhelper"], routing: ["routing"], android: ["android"],
  panel: ["panel"], date: ["values"], swift: ["swift"], wallet: ["wallet"], source: ["source"],
};
const exact = (value, keys) => value && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const count = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 5000;
const positive = (n) => typeof n === "string" && /^[1-9]\d{0,19}$/.test(n);
export function readNativeEvidence(raw, { proof, batchId, runtime, records }, now = new Date()) {
  if (!runtime || !proof || !Array.isArray(records) || !batchId
    || !exact(raw, ["schema", "version", "tag", "browser", "batchId", "scan", "run", "attempt", "at", "rows", "unavailable"])
    || !Array.isArray(raw.unavailable) || new Set(raw.unavailable).size !== raw.unavailable.length
    || raw.unavailable.some((key) => typeof key !== "string" || !Object.hasOwn(runnerNames, key))
    || raw.schema !== 1 || raw.batchId !== batchId || raw.version !== proof.version || raw.tag !== proof.tag_sha
    || raw.browser !== proof.browser_sha || raw.scan !== runtime.runUrl || runtime.version !== raw.version
    || runtime.tag !== raw.tag || runtime.browser !== raw.browser || !positive(raw.run) || !positive(raw.attempt)
    || !isTimestampString(raw.at) || !isTimestampString(runtime.checkedAt) || !Number.isFinite(now.getTime())
    || Date.parse(raw.at) < Date.parse(runtime.checkedAt) || Date.parse(raw.at) > now.getTime()
    || now.getTime() - Date.parse(runtime.checkedAt) > 36 * 3600000
    || !Array.isArray(raw.rows) || raw.rows.length > 400) return null;
  const eligible = new Map(records.filter((pr) => pr.availability?.status === "untested").map((pr) => [pr.pr_number, pr]));
  if (raw.rows.length !== eligible.size) return null;
  const rows = [];
  for (const row of raw.rows) {
    if (!exact(row, ["pr", "merge", "candidates", "observations", "issues", "skipped"]) || !count(row.candidates)
      || !count(row.skipped) || !Array.isArray(row.issues) || row.issues.length > Object.keys(concerns).length
      || new Set(row.issues).size !== row.issues.length
      || row.issues.some((code) => typeof code !== "string" || !Object.hasOwn(concerns, code))
      || !Array.isArray(row.observations) || row.observations.length > 20) return null;
    const record = eligible.get(row.pr);
    const evidence = verifiedBuildEvidence(record);
    if (evidence?.status !== "included" || evidence.merge_sha !== row.merge || evidence.version !== raw.version
      || evidence.tag_sha !== raw.tag || evidence.browser_sha !== raw.browser || hasRevert(record)) return null;
    eligible.delete(row.pr);
    const distinct = new Set();
    let named = 0, related = 0, direct = 0;
    for (const item of row.observations) {
      const method = ["gtest", "junit", "xctest"].includes(item?.kind);
      // Older receipts have no structured match, so leave them unattributed.
      const hasMatch = method && Object.hasOwn(item, "match");
      if (!exact(item, hasMatch ? ["kind", "count", "detail", "match"] : ["kind", "count", "detail"])
        || (hasMatch && !["name", "file"].includes(item.match)) || !Object.hasOwn(evidenceLabels, item.kind)
        || suites[item.kind].every((key) => raw.unavailable.includes(key))
        || !count(item.count) || !item.count || typeof item.detail !== "string" || !item.detail.trim()
        || item.detail.length > 600 || /[\r\n]/.test(item.detail) || distinct.has(item.kind + "/" + item.detail)) return null;
      if (method) named += item.count;
      if (hasMatch && item.match === "name") direct += item.count;
      if (hasMatch && item.match === "file") related += item.count;
      distinct.add(item.kind + "/" + item.detail);
    }
    if (named + row.skipped > row.candidates) return null;
    rows.push({ ...row, named, direct, related, title: record.title, next: record.availability.blocker?.next });
  }
  const runUrl = "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + raw.run + "/attempts/" + raw.attempt;
  return { rows, runUrl, unavailable: raw.unavailable.map((key) => runnerNames[key]), checkedAt: raw.at, version: raw.version };
}
