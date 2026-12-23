import { verifiedBuildEvidence } from "./editorial.js";
import { assertionBinding, buildTestPlan } from "./test-plan.js";
import { PROBES, classifyObservation, validObservation } from "./availability.js";
import { isTimestampString } from "./pr-evidence.js";

export const PLATFORM_ARCH = { macOS: "arm64", Windows: "x64" };
const standard = ["welcome", "shields", "site-list", "pinned-tabs", "recap-menu", "recap-layout"];
const localized = ["welcome", "shields", "site-list"];

// These Linux recipes only read literals from reviewed browser surfaces.
// Neither candidate labels nor flag names can select a route or launch option.
const portable = new Set(["settings-label", "newtab-label", "leo-label", "flag-entry",
  "appearance-switch", "content-switch", "get-started-switch"]);
const specific = /(?:^|[^a-z0-9])(?:linux|wayland|x11|gtk|debian|ubuntu|android|ios|ipad|iphone|mac|macos|osx|win|windows|win32|chromeos)(?=$|[^a-z0-9])/i;

function generatedChecks(platform, prs, release) {
  if (!prs.length) return [];
  const records = new Map(prs.map((pr) => [pr.pr_number, pr]));
  if (records.size !== prs.length) throw new Error("Ambiguous publication rows.");
  const checks = [];
  // Plan against the entire publication first so a revert never disappears
  // because its files, build or platform would not qualify for a UI probe.
  for (const spec of buildTestPlan(prs, Infinity)) {
    if (spec.platform !== "Linux" || !portable.has(spec.action) || !spec.expected
      || spec.fixture || spec.flag || spec.flagId || Object.keys(spec.merges).length !== 1) continue;
    const number = Number(Object.keys(spec.merges)[0]);
    const pr = records.get(number);
    const proof = verifiedBuildEvidence(pr);
    if (!Number.isSafeInteger(number) || number < 1 || proof?.status !== "included"
      || !proof.release_platforms.includes(platform) || proof.merge_sha !== spec.merges[number]
      || !["version", "browser_sha", "tag_sha", "checked_at"].every((key) => proof[key] === release?.[key])
      || pr.files_truncated || pr.file_evidence_complete === false) continue;
    const scope = [pr.title, pr.body_excerpt, ...pr.labels ?? [], ...pr.file_paths, spec.expected].join(" ");
    if (specific.test(scope.replace(/([a-z])([A-Z])/g, "$1 $2"))) continue;
    checks.push({
      ...spec, platform, locale: "en-US", generated: true,
      description: spec.listing ? spec.description.replace("Linux flags page", platform + " flags page") : spec.description,
    });
  }
  return checks;
}

// Fixed contracts shared by the isolated runner, publisher and reader. A
// Windows UI locale requires a separate installation profile and observation.
export function platformPlan(platform, prs = [], release) {
  if (!Object.hasOwn(PLATFORM_ARCH, platform)) return [];
  const cases = (ids, locale) => ids.map((action) => ({
    ...PROBES.find((probe) => probe.id === action), action, locale, platform, generated: false,
    id: locale === "en-US" ? action : action + "-" + locale,
  }));
  const fixed = cases(standard, "en-US");
  if (platform === "Windows") fixed.push(...cases(localized, "fr-FR"));
  return [...fixed, ...generatedChecks(platform, prs, release)];
}

const validKeys = (value, keys) => value !== null && typeof value === "object"
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const fields = ["schema", "platform", "arch", "batch_id", "version", "tag_sha", "browser_sha",
  "chromium_version", "checked_at", "sha256", "run_id", "attempt", "results"];
const observation = ["id", "binding", "locale", "flag_id", "baseline", "positive", "negative", "enabled"];

export function readPlatformReport(raw, proof, batchId, now = new Date(), prs = []) {
  if (!proof || !validKeys(raw, fields) || ![1, 2].includes(raw.schema) || !batchId || raw.batch_id !== batchId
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
  let plan;
  try {
    // Legacy reports contain permanent probes only. A new report must bind
    // every eligible case, including its exact merge and expected wording.
    if (raw.schema === 2 && !Array.isArray(prs)) return null;
    plan = platformPlan(raw.platform, raw.schema === 1 ? [] : prs, proof);
  } catch {
    return null;
  }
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
    generatedCount: checks.filter((item) => item.generated).length,
    platform: raw.platform, arch: raw.arch, version: raw.version, chromium: raw.chromium_version,
    checkedAt: raw.checked_at, sha256: raw.sha256, tag: raw.tag_sha, browser: raw.browser_sha, checks,
    runUrl: "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + raw.run_id + "/attempts/" + raw.attempt,
  };
}
