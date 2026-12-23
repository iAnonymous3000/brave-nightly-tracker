import { groupChanges, hasRevert, verifiedBuildEvidence } from "./editorial.js";

// Device sessions are explicit and local. This is a list of potentially
// affected journeys, never evidence for the PR or authority to start a device.
const journeys = [
  ["ios/brave-ios/Sources/Brave/Frontend/Browser/NewTabPage/Sections/StatsSectionProvider.swift",
    ["iphone", "ios-simulator"], ["recap-menu", "recap-hold"]],
  ["ios/brave-ios/Sources/Onboarding/WelcomeFocus/MetricsOptInOnboardingStep.swift",
    ["iphone", "ios-simulator"], ["metrics-layout"]],
  ["/settings/BraveAppIconPreferences.java", ["android"], ["icon-picker"]],
];

export function devicePlan(rows) {
  const blocked = new Set(groupChanges(rows).filter(hasRevert).flatMap((group) =>
    [group, ...group.related_prs].map((row) => row.pr_number)));
  const matches = [];
  for (const pr of rows) {
    const proof = verifiedBuildEvidence(pr);
    if (blocked.has(pr.pr_number) || proof?.status !== "included") continue;
    for (const [path, targets, cases] of journeys) {
      if (!pr.file_paths?.some((name) => path.startsWith("/") ? name.endsWith(path) : name === path)) continue;
      matches.push({ pr: pr.pr_number, merge: proof.merge_sha, targets, cases, status: "not_run" });
    }
  }
  return matches;
}
