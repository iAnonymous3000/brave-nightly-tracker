import { assertionBinding } from "./test-plan.js";
import { PROBES, classifyObservation, validObservation } from "./availability.js";
import { isTimestampString } from "./pr-evidence.js";

export const PLATFORM_ARCH = { macOS: "arm64", Windows: "x64" };
const standard = ["welcome", "shields", "site-list", "pinned-tabs", "recap-menu", "recap-layout"];
const localized = ["welcome", "shields", "site-list"];

// Fixed contracts shared by the isolated runner, publisher and reader. A
// Windows UI locale requires a separate installation profile and observation.
export function platformPlan(platform) {
  if (!Object.hasOwn(PLATFORM_ARCH, platform)) return [];
  const cases = (ids, locale) => ids.map((action) => ({
    ...PROBES.find((probe) => probe.id === action), action, locale, platform,
    id: locale === "en-US" ? action : action + "-" + locale,
  }));
  return [...cases(standard, "en-US"), ...platform === "Windows" ? cases(localized, "fr-FR") : []];
}

const validKeys = (value, keys) => value !== null && typeof value === "object"
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const fields = ["schema", "platform", "arch", "batch_id", "version", "tag_sha", "browser_sha",
  "chromium_version", "checked_at", "sha256", "run_id", "attempt", "results"];
const observation = ["id", "binding", "locale", "flag_id", "baseline", "positive", "negative", "enabled"];

export function readPlatformReport(raw, proof, batchId, now = new Date()) {
  if (!proof || !validKeys(raw, fields) || raw.schema !== 1 || !batchId || raw.batch_id !== batchId
    || typeof raw.platform !== "string" || !Object.hasOwn(PLATFORM_ARCH, raw.platform)
    || raw.arch !== PLATFORM_ARCH[raw.platform] || !Array.isArray(proof.release_platforms)
    || !proof.release_platforms.includes(raw.platform)
    || raw.version !== proof.version || raw.tag_sha !== proof.tag_sha || raw.browser_sha !== proof.browser_sha
    || typeof raw.chromium_version !== "string" || !/^\d{1,4}\.\d{1,4}\.\d{1,6}\.\d{1,6}$/.test(raw.chromium_version)
    || typeof raw.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(raw.sha256) || /^0+$/.test(raw.sha256)
    || typeof raw.run_id !== "string" || !/^[1-9]\d{0,19}$/.test(raw.run_id)
    || typeof raw.attempt !== "string" || !/^[1-9]\d{0,8}$/.test(raw.attempt)
    || !isTimestampString(raw.checked_at) || !isTimestampString(proof.checked_at) || !Number.isFinite(now.getTime())
    || Date.parse(raw.checked_at) < Date.parse(proof.checked_at) || Date.parse(raw.checked_at) > now.getTime()
    || now.getTime() - Date.parse(raw.checked_at) > 36 * 3600_000) return null;
  const plan = platformPlan(raw.platform);
  if (!Array.isArray(raw.results) || raw.results.length !== plan.length) return null;
  const checks = [];
  for (const [i, spec] of plan.entries()) {
    const result = raw.results[i];
    if (!validKeys(result, observation) || result.locale !== spec.locale
      || result.binding !== assertionBinding(spec) || !validObservation(spec, result)) return null;
    const status = classifyObservation(spec, result);
    checks.push({
      ...spec, ...result, status, prNumbers: Object.keys(spec.merges).map(Number),
      description: status === "inconclusive" ? "The browser did not establish a consistent result. See the test run." : spec.description,
      flag: spec.flag ?? null, flagId: spec.flagId ?? null,
      instruction: status === "flag" ? "Set brave://flags/#" + spec.flagId + " to Enabled and relaunch Nightly." : null,
    });
  }
  return {
    platform: raw.platform, arch: raw.arch, version: raw.version, chromium: raw.chromium_version,
    checkedAt: raw.checked_at, sha256: raw.sha256, tag: raw.tag_sha, browser: raw.browser_sha, checks,
    runUrl: "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + raw.run_id + "/attempts/" + raw.attempt,
  };
}
