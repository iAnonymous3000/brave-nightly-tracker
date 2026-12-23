import { metricsCases } from "./native-metrics.js";
import { panelCases } from "./native-panels.js";
import { codeOnlyReason, groupChanges, hasRevert, verifiedBuildEvidence } from "./editorial.js";
import { isTimestampString } from "./pr-evidence.js";

const cases = [
  ...panelCases,
  ...metricsCases,
  {
    id: "horizontal-tab-layout", revision: 1,
    match: /^(?:\[Tabs\] )?(?:Recompute flex allocation when margin property changes|Relayout horizontal tabs when available width changes)\.?$/i,
    path: "browser/ui/views/tabs/brave_tab_container.cc",
    title: "Horizontal tabs adjust to a group header",
    description: "With horizontal scrolling and scroll buttons enabled, all eight tabs shrank to fit a group header. Removing the group restored their widths. The container stayed the same size and the scroll buttons stayed hidden.",
  },
  {
    id: "vertical-group-restore", revision: 1,
    match: /^(?:\[Tabs\] )?(?:Don't scroll to active tab while layout is locked|Restore vertical tabs after a leading tab group)\.?$/i,
    path: "browser/ui/views/tabs/brave_tab_container.cc",
    title: "Restore a vertical tab group",
    description: "After restarting Nightly with vertical tabs enabled, a pinned tab, two grouped tabs and the previously active trailing tab returned in order. Closing the extra startup tab selected that trailing tab.",
  },
  {
    id: "editcontext-ime", revision: 1,
    match: /^(?:\[Blink\] )?(?:Disable EditContextBeforeInputForIme|Suppress beforeinput for EditContext IME composition)\.?$/i,
    path: "patches/third_party-blink-renderer-platform-runtime_enabled_features.json5.patch",
    title: "EditContext composition events",
    description: "In simulated IME composition, an EditContext editor received text updates without beforeinput. A normal field received beforeinput for the same text. Physical input methods were not tested.",
  },
  {
    id: "leo-clear-all", revision: 1,
    match: /^\[(?:AI Chat|Leo)\]:? (?:Delete|Clear) (?:every conversation|all (?:unloaded )?conversations) when clearing all time\.?$/i,
    path: "components/ai_chat/core/browser/ai_chat_service.cc",
    title: "Clear older Leo history after restart",
    description: "In a disposable profile, two synthetic Leo conversations survived Last hour. With Leo unopened after restart, All time removed both conversations and their entries. The database remained empty after another restart.",
  },
];

// Reuse reviewed journeys only for an explicit matching change on an
// included Linux build. The source never supplies inputs to the browser.
export function nativeDesktopPlan(prs) {
  const skipped = new Set();
  for (const row of groupChanges(prs).filter(hasRevert)) {
    for (const pr of [row, ...row.related_prs]) skipped.add(pr.pr_number);
  }
  const entries = new Map();
  for (const pr of prs) {
    const proof = verifiedBuildEvidence(pr);
    if (!Number.isSafeInteger(pr.pr_number) || pr.pr_number <= 0 || skipped.has(pr.pr_number)
      || proof?.status !== "included" || !proof.release_platforms?.includes("Linux")
      || !Array.isArray(pr.file_paths) || codeOnlyReason(pr) || typeof pr.title !== "string") continue;
    const recipe = cases.find((entry) => entry.match.test(pr.title) && pr.file_paths.includes(entry.path));
    if (!recipe) continue;
    const { id, title, description, revision } = recipe;
    if (!entries.has(id)) entries.set(id, { id, title, description, revision, merges: {} });
    const { merges } = entries.get(id);
    if (merges[pr.pr_number]) throw new Error("Duplicate desktop merge.");
    merges[pr.pr_number] = proof.merge_sha;
  }
  return [...entries.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function desktopBinding(spec) {
  return JSON.stringify([1, spec.id, spec.revision, spec.title, spec.description, spec.merges]);
}

const fields = ["schema", "batch_id", "version", "tag_sha", "browser_sha", "sha256", "chromium_version",
  "platform", "arch", "profile", "run_id", "attempt", "checked_at", "results"];
const exact = (item, keys) => item && Object.keys(item).length === keys.length && keys.every((key) => Object.hasOwn(item, key));

export function readNativeDesktopReport(raw, snapshot, now = new Date()) {
  const release = snapshot?.runtime_report;
  if (!release || !exact(raw, fields) || raw.schema !== 1 || !snapshot.batch_id || raw.batch_id !== snapshot.batch_id
    || raw.platform !== "Linux" || raw.arch !== "x64" || raw.profile !== "fresh-en-US"
    || !["batch_id", "version", "tag_sha", "browser_sha", "sha256", "chromium_version", "platform", "arch"]
      .every((key) => typeof raw[key] === "string" && raw[key] === release[key])
    || !/^(?!0+$)[a-f0-9]{64}$/.test(raw.sha256) || !/^\d+\.\d+\.\d+\.\d+$/.test(raw.chromium_version)
    || typeof raw.run_id !== "string" || !/^[1-9]\d{0,19}$/.test(raw.run_id)
    || typeof raw.attempt !== "string" || !/^[1-9]\d{0,8}$/.test(raw.attempt)
    || !isTimestampString(raw.checked_at) || !isTimestampString(release.checked_at)
    || !Number.isFinite(now.getTime()) || Date.parse(raw.checked_at) < Date.parse(release.checked_at)
    || Date.parse(raw.checked_at) > now.getTime() || now.getTime() - Date.parse(release.checked_at) > 36 * 3600_000
    || !Array.isArray(raw.results) || !Array.isArray(snapshot.prs)) return null;
  let plan;
  try {
    plan = nativeDesktopPlan(snapshot.prs);
  } catch {
    return null;
  }
  if (raw.results.length !== plan.length) return null;
  const results = [];
  for (const [index, spec] of plan.entries()) {
    const item = raw.results[index];
    if (!exact(item, ["id", "binding", "status"]) || item.id !== spec.id || item.binding !== desktopBinding(spec)
      || !["passed", "inconclusive", "unobserved"].includes(item.status)) return null;
    for (const [number, merge] of Object.entries(spec.merges)) {
      const pr = Number(number);
      const proof = verifiedBuildEvidence(snapshot.prs.find((row) => row.pr_number === pr));
      if (!proof || proof.merge_sha !== merge || !["version", "tag_sha", "browser_sha"].every((key) => proof[key] === raw[key])) return null;
      results.push({
        pr, merge, platform: raw.platform, id: spec.id, title: spec.title, status: item.status,
        description: item.status === "passed" ? spec.description : "This browser check did not confirm the expected behavior.",
      });
    }
  }
  return {
    platform: raw.platform, arch: raw.arch, version: raw.version, tag: raw.tag_sha, browser: raw.browser_sha,
    checkedAt: raw.checked_at, sha256: raw.sha256, chromium: raw.chromium_version, results,
    runUrl: "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/" + raw.run_id + "/attempts/" + raw.attempt,
  };
}
