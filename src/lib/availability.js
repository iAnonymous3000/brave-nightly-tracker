import { verificationBlocker } from "./blockers.js";
import { codeOnlyReason, hasRevert, verifiedBuildEvidence } from "./editorial.js";
import { changedTestPaths, untestedScope } from "./test-scope.js";
import { buildTestPlan, resolveAssertion, runtimeCases, testBinding } from "./test-plan.js";
import { isTimestampString } from "./pr-evidence.js";

// Each probe has a human-reviewed, narrow contract. Never turn upstream
// text into URLs, selectors, browser arguments or code to execute.
const recap = { flag: "BraveRecap", flagId: "brave-recap" };
export const PROBES = [
  {
    id: "welcome", title: "Redesigned Welcome page",
    description: "Opening brave://welcome shows the new first screen and its actions. Automatic first-run launch is untested.",
    merges: { 42532: "9b8ea1a07cdb50cdd06693e9f58577743a4eddf2" },
  },
  {
    id: "shields", title: "Cookie exceptions link to Shields",
    description: "The cookie exceptions link opens Shields status and displays both the Shields Up and Shields Down lists.",
    merges: { 42557: "6402e1fc161d817f8640263658846df57675fa7d" },
  },
  {
    id: "site-list", title: "Site exception buttons",
    description: "The four Add buttons in JavaScript and pop-up exceptions align with the right edges of their list headers.",
    merges: { 42556: "9919922e3b0da570b57f084346f2c567ef9ac7a8" },
  },
  {
    id: "pinned-tabs", title: "Shared pinned tabs switch",
    description: "The switch under Appearance → Tabs saves both choices across reloads. PR #42889 changed the initial preference to off after #42842.",
    flag: "BraveSharedPinnedTabs", flagId: "brave-shared-pinned-tabs", setting: true,
    merges: { 42842: "7fee0478a62684f38274de997246759e8ed88365", 42889: "a52aa49736e3e2f1ca5767ed83683fe3fff807c3" },
  },
  {
    id: "recap-menu", title: "Brave Recap in the new tab menu", ...recap,
    description: "On a new tab, choosing “Launch Brave recap” in the Stats menu opens the Recap page. The promotional card is untested.",
    merges: { 42698: "ebe51e0b42afd080cfd166433da9387c5c201687" },
  },
  {
    id: "recap-layout", title: "Wide Recap card in short windows", ...recap,
    description: "The desktop Recap card scales to fit a 1200 × 400 viewport.",
    merges: { 42849: "4e4ddfa08d7efd6c067b53f0a46e867d84c8c9d1" },
  },
];

const outcomes = new Set(["present", "absent", "inconclusive"]);
const MAX_AGE = 36 * 3600_000;
export const runtimeLabels = {
  default: "Available by default", setting: "Setting off by default", flag: "Flag required",
  unobserved: "Effect not observed", setup: "Setup required", skipped: "Not observed in setup", listed: "Flag entry only",
  data: "Release data checked", version: "Chromium version checked",
  component: "Component tests passed", inconclusive: "Check inconclusive", code: "Code only", untested: "Runtime untested",
};

// A flag verdict requires a working positive control and a working negative
// control, with one changed flag. Absence alone never proves a gate.
export function classifyObservation(spec, result) {
  if (spec.id === "copy-js" && result.baseline === "absent") return "unobserved";
  if (spec.conditional && result.baseline === "absent") return "skipped";
  if (spec.listing && result.baseline === "present") return "listed";
  if (spec.independent) {
    return [result.baseline, result.positive, result.negative].every((state) => state === "present")
      ? "default" : "inconclusive";
  }
  if (spec.flag && (result.positive !== "present" || result.negative !== "absent")) return "inconclusive";
  if (result.baseline === "absent" && spec.flag) return "flag";
  if (result.baseline !== "present") return "inconclusive";
  if (["import", "screen-lock", "recap-stats", "news-settings"].includes(spec.fixture)) return "setup";
  if (spec.setting) {
    if (typeof result.enabled !== "boolean") return "inconclusive";
    if (!result.enabled) return "setting";
  }
  return "default";
}

export function validObservation(spec, result) {
  return result?.id === spec.id && outcomes.has(result.baseline) && result.flag_id === (spec.flagId ?? null)
    && (spec.flag ? outcomes.has(result.positive) && outcomes.has(result.negative)
      : result.positive === null && result.negative === null)
    && (result.enabled === null || (spec.setting === true && typeof result.enabled === "boolean" && result.baseline === "present"));
}

export function readRuntimeReport(raw, proof, batchId, now = new Date(), prs = []) {
  if (!proof || !Number.isFinite(now.getTime()) || ![1, 2, 3].includes(raw?.schema) || !batchId || raw.batch_id !== batchId
    || raw.version !== proof.version || raw.tag_sha !== proof.tag_sha || raw.browser_sha !== proof.browser_sha
    || (raw.chromium_version !== undefined && (typeof raw.chromium_version !== "string"
      || !/^\d{1,4}\.\d{1,4}\.\d{1,6}\.\d{1,6}$/.test(raw.chromium_version)))
    || raw.platform !== "Linux" || raw.arch !== "x64" || raw.profile !== "fresh-en-US"
    || typeof raw.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(raw.sha256) || /^0+$/.test(raw.sha256)
    || typeof raw.run_id !== "string" || !/^[1-9]\d{0,19}$/.test(raw.run_id)
    || typeof raw.attempt !== "string" || !/^[1-9]\d{0,8}$/.test(raw.attempt)
    || !isTimestampString(raw.checked_at) || !isTimestampString(proof.checked_at)
    || Date.parse(raw.checked_at) < Date.parse(proof.checked_at)
    || Date.parse(raw.checked_at) > now.getTime() || now.getTime() - Date.parse(raw.checked_at) > MAX_AGE
    || !Array.isArray(raw.results) || raw.results.length !== PROBES.length) return null;
  let plan;
  try {
    if (raw.schema === 3 && !Array.isArray(raw.retained)) return null;
    if (raw.schema === 3) {
      // A newly supported recipe cannot invalidate an earlier scan. Verify
      // every published case against current source, titles and assertions.
      // The independent monitor separately enforces full planner coverage.
      const manifest = new Set(raw.retained.map((entry) => entry.id));
      plan = runtimeCases(prs, raw.retained).filter((spec) => manifest.has(spec.id));
    } else plan = raw.schema === 2 ? buildTestPlan(prs) : [];
  } catch {
    return null;
  }
  if (raw.schema >= 2 && (!Array.isArray(raw.generated) || raw.generated.length !== plan.length)) return null;
  const needsAndroid = plan.some((test) => test.platform === "Android");
  const android = needsAndroid && raw.android;
  if (android && (android.version !== raw.version || android.api !== 35 || android.arch !== "x86_64"
    || typeof android.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(android.sha256)
    || /^0+$/.test(android.sha256) || android.sha256 === raw.sha256)) return null;
  const checks = [];
  for (const current of [...PROBES, ...plan]) {
    const generated = Boolean(current.action);
    const result = (generated ? raw.generated : raw.results).find((item) => item?.id === current.id);
    const spec = raw.schema === 3 ? resolveAssertion(current, result?.binding) : current;
    if (!spec || (raw.schema === 2 && generated && result?.binding !== testBinding(spec))) return null;
    if (spec.platform === "Android" && !android && (result?.baseline !== "inconclusive"
      || [result?.positive, result?.negative].some((state) => state != null && state !== "inconclusive"))) return null;
    if (!validObservation(spec, result)) return null;
    const status = classifyObservation(spec, result);
    let description = spec.description;
    if (spec.id === "android-icon" && spec.revision === "1" && plan.some((test) => test.id === "android-icon-roundtrip")) {
      description = "Settings opens the icon picker. The separate launcher check tests changing the selection.";
    }
    if (status === "inconclusive") description = "The browser did not establish a consistent result. See the test run.";
    if (status === "unobserved") description = "Both a simulated YouTube page and a control copied the original link unchanged. The offline profile may lack the sanitizer policy. This does not establish a rollout default.";
    if (status === "skipped") description = "This step did not appear in the completed Android onboarding flow. Other experiment groups may see a different flow.";
    checks.push({
      ...(raw.schema === 3 ? { revision: spec.revision } : {}),
      id: spec.id, title: spec.title, generated, platform: spec.platform || "Linux",
      fixture: spec.fixture ?? null, merges: spec.merges, prNumbers: Object.keys(spec.merges).map(Number), status,
      description,
      instruction: status === "flag" ? `Set brave://flags/#${spec.flagId} to Enabled and relaunch Nightly.` : null,
      flag: spec.flag || null, flagId: spec.flagId || null,
      baseline: result.baseline, positive: result.positive, negative: result.negative, enabled: result.enabled,
    });
  }
  return {
    chromium: raw.chromium_version ?? null,
    generatedCount: plan.length, retainedCount: raw.schema === 3
      ? plan.filter((spec) => !Object.keys(spec.merges).length).length : 0,
    android: android ? { sha256: android.sha256 } : null,
    version: raw.version, tag: raw.tag_sha, browser: raw.browser_sha, platform: raw.platform,
    sha256: raw.sha256, checkedAt: raw.checked_at, checks,
    runUrl: "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + raw.run_id + "/attempts/" + raw.attempt,
  };
}

// Only bind a result to its original PR when the exact merge belongs to
// this build. Historical observations of other releases remain separate.
export function availabilityFor(pr, report) {
  const proof = verifiedBuildEvidence(pr);
  if (proof?.status !== "included" || hasRevert(pr)) return null;
  const check = report?.version === proof.version && report.tag === proof.tag_sha
    && report.browser === proof.browser_sha && report.checks.find((item) =>
      item.merges[pr.pr_number] === proof.merge_sha && proof.release_platforms?.includes(item.platform)
      && !(item.id === "android-icon-roundtrip" && item.status === "inconclusive"));
  if (check) {
    const { merges: _merges, ...evidence } = check;
    const blocker = ["listed", "skipped", "unobserved", "inconclusive"].includes(check.status)
      ? { blocker: verificationBlocker(pr) } : {};
    return { ...evidence, ...blocker, prNumbers: [pr.pr_number], version: report.version,
      checkedAt: report.checkedAt, runUrl: report.runUrl };
  }
  const reason = codeOnlyReason(pr);
  if (reason) return { status: "code", description: reason };
  const scope = untestedScope(pr);
  const blocker = verificationBlocker(pr);
  const pending = { group: scope.group, blocker, testPaths: changedTestPaths(pr) };
  const upgrade = /^Upgrade from Chromium \d+\.\d+\.\d+\.\d+ to Chromium (\d+\.\d+\.\d+\.\d+)$/.exec(pr.title);
  if (upgrade && report?.chromium && report.version === proof.version && report.tag === proof.tag_sha
    && report.browser === proof.browser_sha && proof.release_platforms?.includes("Linux")
    && ["package.json", "patches/DEPS.patch"].every((file) => pr.file_paths?.includes(file))) {
    const comparison = report.chromium === upgrade[1] ? "matches" : "differs from";
    return { ...pending, status: "version", version: report.version, platform: "Linux", runUrl: report.runUrl,
      description: `Linux Nightly reported Chromium ${report.chromium}. This ${comparison} the target ${upgrade[1]}. Patch behavior remains untested.` };
  }
  return { ...pending, status: "untested", description: "No matching browser result. " + blocker.reason };
}

export function availabilityGroup(result) {
  if (result?.status === "data") return "limited";
  if (!result?.runUrl) return result?.status;
  return ["default", "flag", "setting", "setup"].includes(result.status) ? "verified" : "limited";
}
