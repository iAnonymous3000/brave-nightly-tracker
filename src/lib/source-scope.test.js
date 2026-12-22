import { sourceOnlyReason } from "./source-scope.js";

function files(...paths) {
  return {
    file_paths: paths, changed_files_count: paths.length, observed_files_count: paths.length,
    file_evidence_complete: true, files_truncated: false,
  };
}

test("uses the whole diff for tests, documentation and known developer tools", () => {
  expect(sourceOnlyReason(files("browser/tabs_unittest.cc", "components/ui/menu.test.tsx"))).toMatch(/test suite/);
  expect(sourceOnlyReason(files("docs/build.md", "README.md"))).toMatch(/documentation/);
  expect(sourceOnlyReason(files("tools/cr/alias/commit-msg.py", "tools/recipes/README.md",
    "infra/bots/snapshot_test.py", "build/commands/lib/config.ts"))).toMatch(/tooling/);
  expect(sourceOnlyReason(files("docs/workflow.md", "test/example.cc"))).toMatch(/tests and documentation/);
  // Older collector records predate the boolean flags.
  expect(sourceOnlyReason({ file_paths: ["script/audit_deps.py"], changed_files_count: 1 })).toMatch(/tooling/);
});

test("missing, invalid, partial and contradictory file evidence stays untested", () => {
  const base = files("docs/a.md", "docs/b.md");
  for (const changes of [
    { file_paths: undefined, key_paths: base.file_paths },
    { changed_files_count: 3 }, { changed_files_count: "2" },
    { file_evidence_complete: false }, { files_truncated: true }, { files_truncated: undefined },
    { reported_files_count: 3 }, { observed_files_count: 1 }, { file_paths: ["docs/a.md", "docs/a.md"] },
    files(), files(null), files("docs/../unexpected.md"), files("tools/cr//task.py"),
    files("docs/test.md", "browser/tabs.cc"), files("tools/recipes/job.py", "package.json"),
  ]) expect(sourceOnlyReason({ ...base, ...changes })).toBeNull();
});

test("runtime sources, generic build definitions and interfaces cannot prove absence of user behavior", () => {
  for (const path of [
    "browser/BUILD.gn", "browser/sources.gni", "DEPS", "EXTRA_DEPS", "pnpm-lock.yaml",
    "browser/ui/settings.ts", "components/resource_strings.grdp", "tools/new/product.py",
    "components/test/schema.idl", "test/protocol.webidl", "test/service.mojom", "test/api.idl.test.ts",
    "android/test/widget.cc", "components/test/menu_ios_unittest.cc", "test/Router.swift",
  ]) expect(sourceOnlyReason(files(path))).toBeNull();
});

test("release-note inclusion, mobile work and reverts stay outside automatic source-only decisions", () => {
  const base = files("test/flow.cc");
  for (const changes of [
    { labels: ["release-notes/include"] }, { labels: ["platform/android"] }, { title: "[iOS] Add tests" },
    { title: "Revert tests" }, { body_excerpt: "Reverts #1234" }, { revert_pr_numbers: [17] },
    { related_prs: [{ title: "Revert changes" }] },
  ]) expect(sourceOnlyReason({ ...base, ...changes })).toBeNull();
});

test("a reviewed exception is bound to its PR, merge and complete file list", () => {
  const pr = {
    ...files("browser/ai_chat/BUILD.gn", "browser/ai_chat/workspace_associated_content_browsertest_base.cc"),
    pr_number: 42549, merge_commit_sha: "7cc5e6923657883611adb068f1e3722db241f27a",
    title: "[AI Chat] Disable renderer backgrounding in workspace browser tests",
  };
  expect(sourceOnlyReason(pr)).toMatch(/test harness/);
  expect(sourceOnlyReason({ ...pr, merge_commit_sha: "b".repeat(40) })).toBeNull();
  expect(sourceOnlyReason({ ...pr, pr_number: 17 })).toBeNull();
  expect(sourceOnlyReason({ ...pr, ...files("browser/ai_chat/BUILD.gn") })).toBeNull();
  expect(sourceOnlyReason({ ...pr, files_truncated: true })).toBeNull();
});

test("only reviewed GN target moves with exclusively build files qualify", () => {
  const pr = {
    ...files("browser/ui/BUILD.gn", "browser/ui/views/omnibox/BUILD.gn", "test/BUILD.gn"),
    pr_number: 42693, merge_commit_sha: "23bcd06e6bd4b1c41300f52bfdef8c783a1b9344",
    title: "[componentisation] Modularise //brave/browser/ui/views/omnibox",
  };
  expect(sourceOnlyReason(pr)).toMatch(/GN build definitions/);
  expect(sourceOnlyReason({ ...pr, pr_number: 42609 })).toBeNull();
  expect(sourceOnlyReason({ ...pr, title: "Enable a different build flag" })).toBeNull();
  expect(sourceOnlyReason({ ...pr, build_evidence: { merge_sha: "a".repeat(40) } })).toBeNull();
  expect(sourceOnlyReason({ ...pr, ...files("browser/ui/BUILD.gn", "test/BUILD.gn", "browser/ui/runtime.cc") })).toBeNull();
});

test("Android removals require an exact merge and the author's evidence that the code was dormant", () => {
  const pr = {
    ...files("android/java/org/chromium/chrome/browser/BraveRewardsHelper.java"),
    pr_number: 42662, merge_commit_sha: "c31b3419ddb7989d74ad992e531da74109b4cf8b",
    title: "[Android][Codehealth] Delete the unused favicon fetcher in BraveRewardsHelper",
    body_excerpt: "The separate icon mechanism remains live, so nothing visible changes.",
  };
  expect(sourceOnlyReason(pr)).toMatch(/favicon helper/);
  for (const changes of [
    { body_excerpt: "Unused" }, { merge_commit_sha: "0".repeat(40) }, { pr_number: 42763 },
    { labels: ["release-notes/include"] }, { title: "Revert Android change" },
    files("android/test/handler.idl"), files("browser/runtime.cc"), { files_truncated: true },
  ]) expect(sourceOnlyReason({ ...pr, ...changes })).toBeNull();
});

test("the reviewed Node toolchain update does not set a precedent for dependency updates", () => {
  const pr = {
    ...files("EXTRA_DEPS", "third_party/node/download_node.py"),
    pr_number: 42921, merge_commit_sha: "6b2e723db42a45b58c63f788e28c3bbdd033a2a3",
  };
  expect(sourceOnlyReason(pr)).toMatch(/Node.js/);
  expect(sourceOnlyReason({ ...pr, pr_number: 42922 })).toBeNull();
  expect(sourceOnlyReason({ ...pr, merge_commit_sha: "b".repeat(40) })).toBeNull();
});
