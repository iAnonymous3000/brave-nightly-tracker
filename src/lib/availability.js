import { hasRevert, verifiedBuildEvidence } from "./editorial.js";
import { isTimestampString } from "./pr-evidence.js";

// Each probe has a human-reviewed, narrow contract. Never turn upstream
// text into URLs, selectors, browser arguments or code to execute.
const recap = { flag: "BraveRecap", flagId: "brave-recap" };
export const PROBES = [
  {
    id: "shields", title: "Cookie exceptions link to Shields",
    description: "The link opens Shields status and displays both exception lists.",
    merges: { 42557: "6402e1fc161d817f8640263658846df57675fa7d" },
  },
  {
    id: "site-list", title: "Site exception buttons",
    description: "Add buttons align with the right edge of their site list headers.",
    merges: { 42556: "9919922e3b0da570b57f084346f2c567ef9ac7a8" },
  },
  {
    id: "pinned-tabs", title: "Shared pinned tabs switch",
    description: "The switch under Appearance → Tabs saves both choices across reloads. Sharing across windows is untested.",
    flag: "BraveSharedPinnedTabs", flagId: "brave-shared-pinned-tabs", setting: true,
    merges: { 42842: "7fee0478a62684f38274de997246759e8ed88365", 42889: "a52aa49736e3e2f1ca5767ed83683fe3fff807c3" },
  },
  {
    id: "recap-menu", title: "Brave Recap in the new tab menu", ...recap,
    description: "Launch Brave recap in the Stats menu opens the Recap page. The promotional card is untested.",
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
  inconclusive: "Check inconclusive", code: "Code only", untested: "Runtime untested",
};

// A flag verdict requires a working positive control and a working negative
// control, with one changed flag. Absence alone never proves a gate.
function classify(spec, result) {
  if (spec.flag && (result.positive !== "present" || result.negative !== "absent")) return "inconclusive";
  if (result.baseline === "absent" && spec.flag) return "flag";
  if (result.baseline !== "present") return "inconclusive";
  if (spec.setting) {
    if (typeof result.enabled !== "boolean") return "inconclusive";
    if (!result.enabled) return "setting";
  }
  return "default";
}

export function readRuntimeReport(raw, proof, batchId, now = new Date()) {
  if (!proof || raw?.schema !== 1 || !batchId || raw.batch_id !== batchId
    || raw.version !== proof.version || raw.tag_sha !== proof.tag_sha || raw.browser_sha !== proof.browser_sha
    || raw.platform !== "Linux" || raw.arch !== "x64" || raw.profile !== "fresh-en-US"
    || typeof raw.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(raw.sha256)
    || typeof raw.run_id !== "string" || !/^[1-9]\d{0,19}$/.test(raw.run_id)
    || !isTimestampString(raw.checked_at) || !isTimestampString(proof.checked_at)
    || Date.parse(raw.checked_at) < Date.parse(proof.checked_at)
    || Date.parse(raw.checked_at) > now.getTime() || now.getTime() - Date.parse(raw.checked_at) > MAX_AGE
    || !Array.isArray(raw.results) || raw.results.length !== PROBES.length) return null;
  const checks = [];
  for (const spec of PROBES) {
    const result = raw.results.find((item) => item?.id === spec.id);
    if (!result || !outcomes.has(result.baseline) || result.flag_id !== (spec.flagId ?? null)
      || (spec.flag ? !outcomes.has(result.positive) || !outcomes.has(result.negative)
        : result.positive !== null || result.negative !== null)
      || (result.enabled !== null && (!spec.setting || typeof result.enabled !== "boolean" || result.baseline !== "present"))) return null;
    const status = classify(spec, result);
    checks.push({
      id: spec.id, title: spec.title, prNumbers: Object.keys(spec.merges).map(Number), status,
      description: status === "inconclusive" ? "The browser did not establish a consistent result. See the test run." : spec.description,
      flag: spec.flag || null, flagId: spec.flagId || null,
      baseline: result.baseline, positive: result.positive, negative: result.negative, enabled: result.enabled,
    });
  }
  return {
    version: raw.version, tag: raw.tag_sha, browser: raw.browser_sha, platform: raw.platform,
    sha256: raw.sha256, checkedAt: raw.checked_at, checks,
    runUrl: "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + raw.run_id,
  };
}

function codeOnlyReason(pr) {
  if (pr.pr_number === 42466 && pr.merge_commit_sha === "89f07d1248587d667b59cfd7252f0efe48a1c923") {
    return "The author says this PR adds a Peek controller without an entry point. Later changes need their own checks.";
  }
  const label = pr.labels?.find((name) => /^(no-browser-changes|pr\/(tests|docs)-only)$/i.test(name));
  if (label) return "The PR carries the maintainer label “" + label + "”.";
  if (/^(?:\s*|.*?\/issues\/\d+\s+)no behavio[u]?r changes?[.!](?:\s|$)/i.test(pr.body_excerpt || "")) {
    return "The PR author explicitly reports no behavior change.";
  }
  return null;
}

// Only bind a result to its original PR when the exact merge belongs to
// this build. Historical observations of other releases remain separate.
export function availabilityFor(pr, report) {
  const proof = verifiedBuildEvidence(pr);
  if (proof?.status !== "included" || hasRevert(pr)) return null;
  const spec = PROBES.find((probe) => probe.merges[pr.pr_number] === proof.merge_sha);
  const check = spec && report?.version === proof.version && report.tag === proof.tag_sha
    && report.browser === proof.browser_sha && report.checks.find((item) => item.id === spec.id);
  if (check) return {
    ...check, version: report.version, platform: report.platform, checkedAt: report.checkedAt, runUrl: report.runUrl,
  };
  const reason = codeOnlyReason(pr);
  if (reason) return { status: "code", description: reason };
  return { status: "untested", description: "This merge is in the source. Its behavior has not been verified in this browser." };
}
