import desktop from "./blockers-desktop.js";
import internals from "./blockers-internals.js";
import mobile from "./blockers-mobile.js";
import services from "./blockers-services.js";
import { allTestPaths, untestedScope } from "./test-scope.js";

export const blockerLabels = {
  account: "Account or sync",
  build: "Build or package",
  code: "Source only",
  data: "Test data",
  device: "Platform or device",
  interaction: "Browser interaction",
  native: "Native test suite",
  review: "Expected behavior",
  service: "Controlled service",
};

// The assessment is historical. It must never follow a reused PR number or
// supply executable test instructions, even on a matching revision.
const reviewed = new Map([...desktop, ...internals, ...mobile, ...services]
  .map(([number, sha, kind, reason, next]) => [number, { sha, kind, reason, next }]));

export function reviewedBlocker(pr) {
  const row = reviewed.get(pr?.pr_number);
  if (!row || row.sha !== pr.merge_commit_sha
    || (pr.build_evidence?.merge_sha != null && pr.build_evidence.merge_sha !== row.sha)) return null;
  const { kind, reason, next } = row;
  return { kind, label: blockerLabels[kind], reason, next, reviewed: true };
}

// New changes get a conservative prerequisite from their platform, affected
// tests and surface. A suggestion can never produce a positive verdict.
export function verificationBlocker(pr) {
  const row = reviewedBlocker(pr);
  if (row) return row;
  const scope = untestedScope(pr);
  const hint = (kind, reason, next = scope.description) =>
    ({ kind, reason, label: blockerLabels[kind], next, reviewed: false });
  const tests = allTestPaths(pr);
  const title = typeof pr?.title === "string" ? pr.title : "";
  if (tests.some((path) => /(?:_browser|_interactive_ui_)test\.(?:cc|mm)$/.test(path))) {
    return hint("native", "A changed browser test needs a matching Brave test build and an individual execution result.");
  }
  if (tests.some((path) => /\.(?:java|kt|swift)$/.test(path))) {
    return hint("native", "The mobile test target needs a platform runner and a result for the affected test.");
  }
  if (["iOS", "Native desktop"].includes(scope.group)) {
    return hint("device", "The affected OS integration needs a matching platform and configuration.");
  }
  if (scope.group === "Accounts and sync" || /\b(?:sign.in|log.in|sync|account)\b/i.test(title)) {
    return hint("account", "Fresh profiles lack the test identity or synchronized state this flow needs.");
  }
  if (/\b(?:l10n|translations?|migration|database|pdf|p3a)\b/i.test(title) || scope.group === "Wallet") {
    return hint("data", "The affected state needs a reproducible sample and a check of the resulting data or UI.");
  }
  if (scope.group === "Service or data") {
    return hint("service", "Offline probes need a controlled response or synthetic event for this flow.");
  }
  if (scope.group === "Browser internals") {
    if (/^Build /.test(scope.description)) return hint("build", "A reproducible build and output comparison are missing.");
    return hint("native", "This internal result needs an assertion in the affected target.");
  }
  if (scope.group === "Desktop interaction" || scope.group === "Android") {
    return hint("interaction", "The available evidence leaves the expected browser interaction unconfirmed.");
  }
  return hint("review", "The affected surface and observable success condition still need review.");
}
