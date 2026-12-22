import snapshot from "../fixtures/editorial-holdout.json";
import { editorialFor, groupChanges, hasRevert, runtimeObservationsFor, verifiedBuildEvidence } from "./editorial.js";
import {
  buildHeuristicClassification, buildLeoPostPrompt, buildLeoReviewPrompt,
  mergePRRecords, normalizeSearchItem, refreshHeuristicClassification,
} from "./tracker-core.js";

const nightly = { milestone: "1.104.x - Nightly", file_evidence_complete: true };
const sidebar = {
  ...nightly, pr_number: 42863, title: "[Sidebar] Move built-in item icons and panel ids into the catalog",
  body_excerpt: "No behavior changes. Moved prebuilt list to built_in_item_catalog.h.",
  key_paths: ["browser/ui/views/sidebar/sidebar_items_contents_view.cc"],
};

describe("editorial regression cases", () => {
  test.each([
    [42715, "fix(android): stop a tab showing the previous page's favicon during a navigation", "test/BUILD.gn"],
    [41866, "[AI Chat] Fix copying from the conversation while the @ menu is open", "attachments_menu.test.tsx"],
    [42638, "[Wallet] Show the full site origin when its eTLD+1 repeats", "create_site_origin.test.tsx"],
    [41997, "[Shared Pinned Tabs]: Fix session restore bug resulting in duplicate tabs", "tabs/test/BUILD.gn"],
  ])("a supporting test file does not hide #%s", (pr_number, title, path) => {
    const pr = { ...nightly, pr_number, title, key_paths: ["browser/ui/view.cc", path], changed_files_count: 2 };
    expect(buildHeuristicClassification(pr).impact).toBe("medium");
  });

  test.each([
    [42610, "Take the profile from its owner in the Android tests", "pr/tests-only"],
    [42650, "Add a best practice for Connection-Allowlist use", "no-browser-changes"],
    [41996, "Add best practice: scope tab data to navigation, page, or document", "pr/docs-only"],
  ])("respects explicit maintenance metadata for #%s", (pr_number, title, label) => {
    const row = { ...nightly, pr_number, title, labels: [label], key_paths: ["wallet/settings/panel.ts"] };
    expect(buildHeuristicClassification(row)).toMatchObject({ impact: "noise", is_feature: false });
  });

  test("retains release labels, explicit branches, and merge IDs", () => {
    const labels = ["release-notes/include", "release-notes/exclude", "uplift", "backport"];
    expect(normalizeSearchItem({ labels, base: { ref: "master" }, merge_commit_sha: "a".repeat(40) }))
      .toMatchObject({ labels, base_branch: "master", merge_commit_sha: "a".repeat(40) });
    const conflict = editorialFor({ ...sidebar, labels: ["release-notes/include"] });
    expect(conflict.needsReview).toBe(true);
    expect(conflict.type).not.toBe("maintenance");
  });

  test("both prompts preserve negative evidence when an old high ranking is refreshed", () => {
    const row = refreshHeuristicClassification({ ...sidebar, is_feature: true, impact: "high", classifier_source: "heuristic" });
    expect(row).toMatchObject({ is_feature: false, impact: "noise" });
    for (const prompt of [buildLeoPostPrompt([row]), buildLeoReviewPrompt([row])]) {
      expect(prompt).toContain("No behavior changes");
      expect(prompt).not.toContain("confidence_percent");
      expect(prompt).toContain("Never infer runtime availability");
    }
  });
});

// Hand-labelled, balanced sample from a prior month. Labels ask whether to
// review, not whether a change shipped. Deliberately keep the misses visible.
// On 2b5d41a: 11 of 12 review candidates surfaced, 8 of 12 maintenance items hidden.
test("held-out September triage sample retains review candidates with known maintenance spillover", () => {
  const results = snapshot.rows.map((row) => ({
    ...row, hidden: buildHeuristicClassification(row).impact === "noise",
  }));
  const kept = results.filter((row) => row.expected === "review" && !row.hidden).length;
  const hidden = results.filter((row) => row.expected === "maintenance" && row.hidden).length;
  expect(kept).toBe(12);
  expect(hidden).toBeGreaterThanOrEqual(6);
});

describe("related changes", () => {
  test("group by source even when an uplift appears first, never by title or issue", () => {
    const source = { pr_number: 42428, title: "[iOS] Add setting to control tab-switch toolbar gesture" };
    const rows = [
      { pr_number: 42438, body_excerpt: "Uplift of #42428" },
      { pr_number: 1, title: source.title, body_excerpt: "Resolves #42428" },
      source,
      { pr_number: 42437, body_excerpt: "Uplift of https://github.com/brave/brave-core/pull/42428" },
      { pr_number: 2, body_excerpt: "Reverts brave/brave-core#42428" },
    ];
    const groups = groupChanges(rows);
    expect(groups.map((p) => p.pr_number)).toEqual([42428, 1]);
    expect(groups[0].related_prs.map((p) => p.pr_number)).toEqual([42438, 42437, 2]);
    expect(groups[0].related_prs.every((p) => !p.related_prs)).toBe(true);
    expect(hasRevert(groups[0])).toBe(true);
    expect(editorialFor(groups[0])).toMatchObject({ status: "Revert reported", needsReview: true, platforms: ["iOS"] });
    expect(source.related_prs).toBeUndefined();
  });

  test("does not fold unrelated targets of a combined uplift into each other", () => {
    const rows = [{ pr_number: 1 }, { pr_number: 2 }, { pr_number: 3, body_excerpt: "Uplift of #1 Uplift of #2" }];
    expect(groupChanges(rows)).toHaveLength(3);
  });

  test("a combined revert warns on every original without merging those originals", () => {
    const rows = [{ pr_number: 1 }, { pr_number: 2 }, { pr_number: 3, body_excerpt: "Reverts #1 Reverts #2" }];
    const groups = groupChanges(rows);
    expect(groups.map((p) => p.pr_number)).toEqual([1, 2, 3]);
    expect(groups.every(hasRevert)).toBe(true);
    expect(groups[0].revert_pr_numbers).toEqual([3]);
    expect(editorialFor(groups[1]).status).toBe("Revert reported");
  });
});

describe("source and runtime evidence", () => {
  const proof = {
    status: "included", merge_sha: "a".repeat(40), tag_sha: "b".repeat(40), browser_sha: "c".repeat(40),
    version: "v1.104.16", release_url: "https://github.com/brave/brave-browser/releases/tag/v1.104.16",
    published_at: "2026-01-01T00:00:00Z", checked_at: "2026-01-02T00:00:00Z", release_platforms: ["iOS"],
  };
  const row = { ...sidebar, merge_commit_sha: proof.merge_sha, base_branch: "master", build_evidence: proof };

  test("rejects mismatched and malformed evidence", () => {
    expect(verifiedBuildEvidence(row)).toEqual(proof);
    for (const patch of [{ browser_sha: "0".repeat(40) }, { merge_sha: proof.tag_sha }, { version: [proof.version] },
      { checked_at: "invalid" }, { checked_at: "2099-01-02T00:00:00Z" }, { release_platforms: [{}] },
      { release_url: "https://example.org/" }, { status: "unknown" }]) {
      expect(verifiedBuildEvidence({ ...row, build_evidence: { ...proof, ...patch } })).toBeNull();
    }
    expect(runtimeObservationsFor(row)).toEqual([]);
  });

  test("search without proof preserves valid ancestry, but a subsequent unavailable check invalidates it", () => {
    const incoming = { ...sidebar, merge_commit_sha: null, base_branch: null };
    const [kept] = mergePRRecords([row], [incoming], proof.checked_at);
    expect(kept).toMatchObject({ build_evidence: proof, merge_commit_sha: proof.merge_sha, base_branch: "master" });
    const unknown = { status: "unknown", reason: "source-unavailable", checked_at: "2026-01-03T00:00:00Z" };
    const [later] = mergePRRecords([kept], [{ ...incoming, build_evidence: unknown }], unknown.checked_at);
    expect(later.build_evidence).toEqual(unknown);
    expect(verifiedBuildEvidence(later)).toBeNull();
  });

  test("verification order is independent of PR metadata observation order", () => {
    const unknown = { status: "unknown", reason: "source-unavailable", checked_at: "2026-01-03T00:00:00Z" };
    const unavailable = { ...sidebar, build_evidence: unknown, last_scanned_at: proof.published_at };
    const newerMetadata = { ...row, last_scanned_at: proof.checked_at, title: "Newer title" };
    for (const [a, b] of [[unavailable, newerMetadata], [newerMetadata, unavailable]]) {
      const [merged] = mergePRRecords([a], [b], unknown.checked_at);
      expect(merged).toMatchObject({ title: "Newer title", build_evidence: unknown });
      expect(verifiedBuildEvidence(merged)).toBeNull();
    }
  });

  test("runtime evidence requires a specific version, platform, flag configuration and same-PR public citation", () => {
    const observation = { platform: "iOS", version: proof.version, checked_at: proof.checked_at,
      flag: "default profile", result: "observed", source_url: "https://github.com/brave/brave-core/pull/42863#issuecomment-123" };
    const annotated = { ...row, runtime_observations: [observation, { ...observation, flag: "" },
      { ...observation, source_url: observation.source_url.replace("42863", "777") }] };
    expect(runtimeObservationsFor(annotated)).toEqual([observation]);
    expect(buildLeoReviewPrompt([annotated])).toContain(observation.source_url);
  });
});
