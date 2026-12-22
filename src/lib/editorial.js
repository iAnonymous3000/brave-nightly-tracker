import { sourceOnlyReason } from "./source-scope.js";
import { isTimestampString } from "./pr-evidence.js";

// The browser and scheduled scanner use the same editorial rules. A PR's
// release channel, the kind of work and proof of build ancestry are independent.
export function isTestPath(path) {
  return /(?:^|\/)(?:tests?|testing|test_data|javatests|junit|__tests__|mocks?|fixtures?|specs?)(?:\/|$)|(?:^|[._/-])(?:(?:unit|ui|browser|interactive_ui|api|integration)?tests?|spec|mock|fixture)(?=[._/-]|$)|Test(?:s|Case)?\.[a-z]+$/.test(path);
}

export function isLocalizationPath(path) {
  return /\.lproj\/|\.(?:strings|grd|xtb)$|(?:^|\/)(?:locales?|translations?|i18n|l10n)\//i.test(path);
}

export function descriptionForClassification(value) {
  // Ignore template instructions but keep the original excerpt for reviewers.
  return String(value || "").split(/(?:^|\s)(?:#{1,6}\s*(?:test(?:ing| plan)?|verification|checklist|reviewers?)\b|(?:test plan|pre-approval checklist):)/i)[0];
}

function relation(pr) {
  const title = pr.title || "";
  const description = descriptionForClassification(pr.body_excerpt);
  const references = /\b(uplift(?:ed)?|backport(?:ed)?|reverts?|reverted)\s+(?:(?:of|from|the|pr)\s+)*(?:(?:brave\/brave-core)?#|https:\/\/github\.com\/brave\/brave-core\/pull\/)(\d+)\b/gi;
  const matches = [...description.matchAll(references)];
  const revert = /^\s*(?:\[[^\]]+\]\s*)*revert\b/i.test(title)
    || matches.some((m) => /^revert/i.test(m[1]));
  const uplift = /\b(?:uplift(?:ed)?|backport(?:ed)?)\b/i.test(title)
    || matches.length || pr.labels?.some((label) => /^(uplift|backport)(?:\b|\/)/i.test(label));
  if (!revert && !uplift) return null;
  const targets = matches.filter((m) => /^revert/i.test(m[1]) === revert)
    .map((m) => Number(m[2])).filter((n) => Number.isSafeInteger(n) && n > 0 && n !== pr.pr_number);
  return { type: revert ? "revert" : "uplift", targets: [...new Set(targets)].sort((a, b) => a - b) };
}

// Only suppress based on file types when we have the whole list. A selection
// of eight interesting paths is not the complete diff of a large PR.
export function pathOnlyKind(pr) {
  const paths = pr.file_paths?.length ? pr.file_paths : pr.key_paths || [];
  if (!paths.length || pr.files_truncated || pr.file_evidence_complete === false
    || pr.changed_files_count !== paths.length) return null;
  if (paths.every(isTestPath)) return "tests";
  if (paths.every(isLocalizationPath)) return "translations";
  if (paths.every((path) => /(?:^|\/)docs?\/|\.md$/i.test(path))) return "documentation";
  return null;
}

export function codeOnlyReason(pr) {
  if (pr.labels?.some((name) => /^release[- /]notes?[/:-]include$/i.test(name))) return null;
  if (pr.pr_number === 42466 && pr.merge_commit_sha === "89f07d1248587d667b59cfd7252f0efe48a1c923") {
    return "The author says this PR adds a Peek controller without an entry point. Later changes need their own checks.";
  }
  const label = pr.labels?.find((name) => /^(no-browser-changes|pr\/(tests|docs)-only)$/i.test(name));
  if (label) return "The PR carries the maintainer label “" + label + "”.";
  if (/^(?:\s*|.*?\/issues\/\d+\s+)no behavio[u]?r changes?[.!](?:\s|$)/i.test(pr.body_excerpt || "")) {
    return "The PR author explicitly reports no behavior change.";
  }
  return sourceOnlyReason(pr);
}

export function assessChange(pr) {
  const title = (pr.title || "").replace(/^(?:\[[^\]]+\]\s*)+/, "").trim();
  const description = descriptionForClassification(pr.body_excerpt);
  const links = relation(pr);
  if (links) {
    const ids = links.targets.map((n) => "#" + n).join(", ");
    return links.type === "revert"
      ? { type: "revert", reason: `Reverts earlier work${ids ? " on " + ids : ""}. Check the affected branches and scope.` }
      : { type: "uplift", reason: `Backports an earlier change${ids ? " from " + ids : ""}. Check the target branch.` };
  }

  const labels = pr.labels || [];
  const nonProduct = labels.find((label) => /^(?:pr\/(?:tests|docs)-only|no-browser-changes)$/i.test(label));
  const releaseNote = labels.some((label) => /^release[- /]notes?[/:-]include$/i.test(label));
  const only = pathOnlyKind(pr);
  const maintenance = (reason) => releaseNote
    ? { type: "change", reason: "Release-note inclusion conflicts with maintenance signals. Review the diff." }
    : { type: "maintenance", reason };
  if (nonProduct) return maintenance(`Maintainer label: ${nonProduct}.`);
  if (/\bno (?:(?:user[- ](?:facing|visible)|functional|observable|runtime|browser) )?(?:behavio[u]?r(?:al)? )?changes?\b|\bno user impact\b/i.test(description)) {
    return maintenance("The author reports no change in behavior.");
  }
  const codeOnly = codeOnlyReason(pr);
  if (codeOnly) return maintenance(codeOnly);
  if (only) return maintenance(`All recorded files are ${only}.`);
  if (/^(?:roll|bump|upgrade|update) (?:from )?(?:chromium|deps?|dependencies|version|toolchain)\b|^chore\(deps\)/i.test(title)) {
    return maintenance("Dependency or toolchain update.");
  }
  if (/^(?:add|update|import|sync|pull) (?:new )?(?:translations?|locali[sz]ations?|locales?)\b/i.test(title)) {
    return maintenance("Translation update.");
  }
  if (/^(?:add |update |run |disable )?(?:browser |unit |integration )?tests?\b|^fix (?:flaky |failing )?(?:browser |unit )?tests?\b/i.test(title)) {
    return maintenance("The title describes test work.");
  }
  if (/^(?:refactor|cleanup|clean up)\b|\b(?:test best[- ]practice|flaky test|test isolate|stub (?:methods?|implementation))\b/i.test(title)) {
    return maintenance("The title describes internal engineering work.");
  }

  // A path can support a specific claim in the title, never make one by itself.
  if (/\b(?:fix(?:es|ed|ing)?|crash(?:es)?|regression|restore[sd]?|prevent[sd]?|corrects?)\b/i.test(title)) {
    return { type: "fix", reason: "The title describes a fix. Confirm the user impact." };
  }
  const action = /\b(?:adds?|enables?|introduces?|supports?|allows?|exposes?)\b|^new\b/i.test(title);
  const surface = /\b(?:settings?|options?|panels?|dialogs?|toggles?|toolbars?|menus?|buttons?|icons?|onboarding|shortcuts?|gestures?|tabs?|notifications?|indicators?|themes?|signing flow)\b/i.test(title);
  const userImpact = /\b(?:users? can|you can|user impact|user-facing)\b/i.test(description);
  if (action && (surface || userImpact || releaseNote) && !/\b(?:tests?|logging|helpers?|stubs?|internals?|prep|flag|handlers?|api|plumbing|scaffolding)\b/i.test(title)) {
    return { type: "feature", reason: surface
      ? "The title describes a new or enabled product control."
      : "The PR describes a new capability with a user-facing signal." };
  }
  if (releaseNote) return { type: "change", reason: "Flagged for release notes. Verify user impact." };
  return { type: "change", reason: "User impact is unclear from the PR metadata." };
}

function platformsFor(pr) {
  const text = [pr.title, ...(pr.labels || []), ...(pr.key_paths || []).filter((path) => !isTestPath(path))].join(" ");
  return [
    ["Android", /\bandroid\b/i], ["iOS", /\b(?:ios|iphone|ipad)\b/i],
    ["Windows", /\bWindows\b|\bwin32\b|\/win\//], ["macOS", /\b(?:mac|macos|osx)\b/i],
    ["Linux", /\blinux\b/i], ["Desktop", /\bdesktop\b/i],
  ].filter(([, pattern]) => pattern.test(text)).map(([name]) => name);
}

// A browser can check the shape and PR binding of a reported proof. It cannot
// reproduce the collector's Git traversal or infer enabled behavior from a tag.
export function verifiedBuildEvidence(pr) {
  const proof = pr?.build_evidence;
  if (!proof || !["included", "after"].includes(proof.status) || typeof proof.version !== "string"
    || !/^v\d+\.\d+\.\d+$/.test(proof.version)
    || proof.release_url !== "https://github.com/brave/brave-browser/releases/tag/" + proof.version
    || ![proof.merge_sha, proof.tag_sha, proof.browser_sha].every((value) => typeof value === "string" && /^[a-f0-9]{40}$/.test(value) && !/^0+$/.test(value))
    || proof.merge_sha !== pr.merge_commit_sha
    || (proof.release_platforms != null && (!Array.isArray(proof.release_platforms)
      || !proof.release_platforms.every((name) => PLATFORMS.has(name))))
    || (proof.status === "after" && proof.merge_sha === proof.tag_sha)
    || !isTimestampString(proof.published_at) || !isTimestampString(proof.checked_at)
    || Date.parse(proof.checked_at) > Date.now()
    || Date.parse(proof.checked_at) < Date.parse(proof.published_at)) return null;
  return proof;
}

const PLATFORMS = new Set(["Android", "iOS", "Linux", "Windows", "macOS"]);

// Only expose explicitly sourced observations. A platform name in a path or
// release asset does not establish that a feature ran on that platform.
export function runtimeObservationsFor(pr) {
  if (!Number.isSafeInteger(pr?.pr_number) || pr.pr_number <= 0 || !Array.isArray(pr.runtime_observations)) return [];
  const prefix = "https://github.com/brave/brave-core/pull/" + pr.pr_number + "#issuecomment-";
  return pr.runtime_observations.filter((item) => item && PLATFORMS.has(item.platform)
    && typeof item.source_url === "string" && item.source_url.startsWith(prefix)
    && /^[1-9]\d*$/.test(item.source_url.slice(prefix.length))
    && typeof item.version === "string" && /^v\d+\.\d+\.\d+$/.test(item.version)
    && isTimestampString(item.checked_at) && Date.parse(item.checked_at) <= Date.now()
    && typeof item.flag === "string" && item.flag.trim() && item.flag.length <= 160
    && ["observed", "not-observed"].includes(item.result))
    .map(({ platform, version, checked_at, source_url, flag, result }) => (
      { platform, version, checked_at, source_url, flag, result }
    ));
}

function hasRelatedRevert(pr) {
  return Boolean(pr.revert_pr_numbers?.length)
    || Boolean(pr.related_prs?.some((other) => relation(other)?.type === "revert"));
}

export function hasRevert(pr) {
  return relation(pr)?.type === "revert" || hasRelatedRevert(pr);
}

export function editorialFor(pr) {
  let { type, reason } = assessChange(pr);
  if (pr.manual_override?.impact) {
    if (pr.impact === "noise") type = "maintenance";
    else if (type === "maintenance") type = "change";
    reason = "Impact set by the reviewer.";
  }
  const relatedRevert = hasRelatedRevert(pr);
  if (relatedRevert) reason = "A related PR reverts earlier work. Verify which changes remain.";
  const intent = /\bnightly\b/i.test(pr.milestone || "")
    || (isTimestampString(pr.nightly_intent_observed_at) && /\bnightly\b/i.test(pr.nightly_intent_milestone || ""));
  const proof = verifiedBuildEvidence(pr);
  let status = intent ? "Nightly intent" : "Merged";
  if (proof?.status === "included") status = "Build ancestry verified";
  if (proof?.status === "after") status = "After checked build";
  const reverted = relatedRevert || relation(pr)?.type === "revert";
  if (reverted) status = "Revert reported";
  const needsReview = reverted || type === "change"
    || (type !== "maintenance" && (pr.file_evidence_complete !== true || pr.files_truncated || !intent));
  return { type, reason, platforms: platformsFor(pr), needsReview: Boolean(needsReview), status };
}

export function groupChanges(prs) {
  // Exact references only. Matching titles or issue links do not establish
  // identity. Multiple targets form a separate family to avoid merging unrelated PRs.
  const groups = new Map();
  const reverts = new Map();
  for (const { related_prs: _related, revert_pr_numbers: _reverts, ...pr } of prs) {
    const link = relation(pr);
    if (link?.type === "revert") {
      for (const target of link.targets) {
        if (!reverts.has(target)) reverts.set(target, []);
        reverts.get(target).push(pr.pr_number);
      }
    }
    const key = link?.targets.length ? link.targets.join(",") : String(pr.pr_number);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pr);
  }
  return [...groups].map(([key, members]) => {
    const primary = members.find((p) => String(p.pr_number) === key) || members[0];
    // A combined revert or a revert of an uplift can affect multiple groups.
    // Flag every target while displaying each PR only once.
    const references = members.flatMap((p) => reverts.get(p.pr_number) || []);
    return { ...primary, related_prs: members.filter((p) => p !== primary), revert_pr_numbers: [...new Set(references)] };
  });
}
