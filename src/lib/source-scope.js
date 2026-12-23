import { reviewedBlocker } from "./blockers.js";

// Reviewed against the public author descriptions and complete file lists.
// Each explanation applies to this merge alone. Follow-ups can activate a
// previously unused helper, so never infer the state of a later build here.
const reviewed = new Map([
  [41748, ["f1c2e1bb2c5902473330362e4b8523abd8ba5332", 4,
    "The author says nothing called the two new ENS address helpers in this PR."]],
  [42345, ["a4caa10ac6537e43579870bc16a1578e740af585", 8,
    "This PR adds replacement-rule stubs and test helpers pending Rust engine support."]],
  [42619, ["b4b509e3e8ea52c51cc999cf39ff0b12aba5b7a0", 6,
    "The author says nothing created the VPN helper client stub in this PR."]],
  [42534, ["d39601dabbcfde129085dcb0e3e33ec89421dab9", 4,
    "This PR moves playlist build targets and removes stubs the author says were always compiled out."]],
  [42549, ["7cc5e6923657883611adb068f1e3722db241f27a", 2,
    "The backgrounding change targets the AI Chat workspace browser test harness."]],
  [42184, ["c6d883b7d2c8514a7fa85d1952a0330eeb3985f1", 5,
    "This PR lets development tools discover the repository’s agent skills."]],
  [42611, ["c36253bfde9c454e3a200e641348e46e19d0db32", 2,
    "This PR removes obsolete CI configuration and a developer command."]],
  [42801, ["1a9411a36414c03d24809fe53804411b98af2c79", 6,
    "The build commands switch to Node’s built-in text styling for terminal output."]],
  [42128, ["4760e2af3dc2b57220bb21f70fa26e9973aa71d5", 22,
    "This PR adds a parser and tests. The loader that uses the parser arrives separately in #42129."]],
  [42468, ["14b46e85b98b8ccf0366b0dca949352ccafd7d89", 5,
    "This PR changes how Linux build tooling obtains the pixz compression utility."]],
  [42630, ["cbb438e2261eb2b669ef08227920f0028253fa5f", 31,
    "The build scripts stop overriding the Python search path for GN build actions."]],
  [42921, ["6b2e723db42a45b58c63f788e28c3bbdd033a2a3", 2,
    "This PR updates the Node.js version fetched for the development toolchain."]],
]);

// GN can control runtime features. These particular merges describe splitting
// existing build targets and contain only GN target or source-list files.
const targetMoves = new Map([
  [42471, ["5bbebf380cd7c49110e03ff0d0e58ab75d507429", 3]],
  [42558, ["4d389a9a62611d2acf660ca56aed64077e150b35", 5]],
  [42559, ["0c900e4fa43c670af480bd923b1613dd287538b3", 3]],
  [42560, ["0e921f137f445cbad8e50e71b0f10fef384d5ebc", 19]],
  [42561, ["7b528d30f92e45ffa8f0e1ed372492ef2eb7f054", 3]],
  [42562, ["15748c7a32702d3611d0a27770b5bfa9f5683fa0", 3]],
  [42693, ["23bcd06e6bd4b1c41300f52bfdef8c783a1b9344", 3]],
  [42729, ["6312dbb6c40a11f0b7623e49d768e77ee04a2692", 4]],
  [42811, ["ea7f7444ae71f0b1f184a904d59ea7a1ff8e5ef2", 4]],
  [42812, ["eb90014f80787d41ccebc8d201e005e5d5c368ee", 6]],
]);

// An Android cleanup title alone proves nothing. Require the original merge
// and the author's specific evidence for why the removed code was dormant.
const androidRemovals = new Map([
  [42545, ["3e6a4bf3905e74903a9f53764725459da5538595", 3, "Nothing reads that key",
    "The author reports that nothing reads the old Android data saver promo preference."]],
  [42589, ["c93bb61c2db967be88e723d1925bfb8e3f69dd9c", 7, "that branch could not run",
    "The removed tab creation override only handled Android 6 or earlier. The author gives Android 10 as the minimum."]],
  [42647, ["a30cd28ff281c7c14011ff0a984be0498d19760f", 11, "none of it can run any more",
    "The only entry point to this Android Stats sharing code was removed in #34451."]],
  [42662, ["c31b3419ddb7989d74ad992e531da74109b4cf8b", 1, "nothing visible changes",
    "The author says the only caller of this Android favicon helper was removed in #34451."]],
  [42663, ["2108781ecb69324bd54d2cbfa9f25ca759c3d3f6", 2, "have no callers anywhere",
    "The author reports that the old Android Rewards constants and helpers had no remaining callers."]],
  [42756, ["290bee8c4530fd13766ecb0a360d77b6843a1c06", 1, "methods that already have no callers",
    "The author reports that the deleted Android TabUtils methods had no callers."]],
]);

// These exceptions were checked against the individual public merge diffs.
// Keep the full file set, including removed paths reported by GitHub. Other
// interface, mobile and mixed source changes still require their own review.
const sameOutput = "The generated C++ is unchanged.";
const reviewedDiffs = new Map([
  [42891, ["db4bd949ffca5ec6bc09927326008307bf3a134b", [
    "components/endpoint_client/BUILD.gn", "components/endpoint_client/README.md",
    "components/endpoint_client/json_test_endpoint_bodies.idl",
    "components/endpoint_client/json_test_endpoint_bodies.webidl",
  ], "Only the test endpoint schema, its build reference and documentation changed."]],
  [42894, ["5416e231ec0d0b67ef77206373d6cbf61e6bb803", [
    "components/ai_chat/core/browser/BUILD.gn", "components/ai_chat/core/browser/brave_search_responses.idl",
    "components/ai_chat/core/browser/brave_search_responses.webidl",
  ], "The Search response schema moved to WebIDL. The author reports unchanged generated C++.", sameOutput]],
  [42895, ["741ace1248709a88b9424c4afad3f57f3fae4434", [
    "components/email_aliases/BUILD.gn", "components/email_aliases/email_aliases_api.webidl",
  ], "The Email Aliases schema moved to WebIDL. The author reports unchanged generated C++.", sameOutput]],
  [42609, ["8ca76f90579a28f7ad72fa079bc18bd57bf5ef77", [
    "browser/playlist/test/BUILD.gn", "browser/sources.gni", "browser/ui/BUILD.gn",
    "browser/ui/browser_window/internal/BUILD.gn", "browser/ui/views/side_panel/BUILD.gn",
    "browser/ui/views/side_panel/brave_side_panel_coordinator.cc", "browser/ui/views/side_panel/playlist/BUILD.gn",
    "browser/ui/views/side_panel/wallet/BUILD.gn", "browser/ui/webui/BUILD.gn",
  ], "The side panel build targets moved. The only C++ edit removed an unused include."]],
  [42577, ["ed1b3b51e9c767e1ef83355f2b70d860c3021f52", [
    "ios/nala/BUILD.gn",
  ], "The iOS Nala framework changed one build rule import to use the upstream Swift framework rule."]],
  [42864, ["442e7f3bb2826cd609f1b12ac79c6cfc4f30803e", [
    "android/java/org/chromium/chrome/browser/notifications/retention/RetentionNotificationUtil.java",
  ], "The extracted Android notification helper keeps the same IDs, delays, channel and message resources."]],
  [42364, ["f82a94253b1d5106b3d7c0304075080d0d4c70dd", [
    "browser/resources/brave_new_tab_page_refresh/state/browser_background_store.test.ts",
    "browser/resources/brave_new_tab_page_refresh/state/top_sites_store.ts",
    "browser/ui/webui/brave_new_tab_page_refresh/BUILD.gn",
    "browser/ui/webui/brave_new_tab_page_refresh/brave_new_tab_page.mojom",
    "browser/ui/webui/brave_new_tab_page_refresh/brave_new_tab_page_ui.cc",
    "browser/ui/webui/brave_new_tab_page_refresh/new_tab_page_handler.cc",
    "browser/ui/webui/brave_new_tab_page_refresh/new_tab_page_handler.h",
    "components/ntp_background_images/browser/BUILD.gn", "components/ntp_background_images/browser/DEPS",
    "components/ntp_background_images/browser/mojom/ntp_background_images.mojom",
    "components/ntp_background_images/browser/sponsored_content/site/sponsored_sites_provider.cc",
    "components/ntp_background_images/browser/sponsored_content/site/sponsored_sites_provider.h",
    "components/ntp_background_images/browser/sponsored_content/site/sponsored_sites_provider_unittest.cc",
    "test/BUILD.gn",
  ], "The author reports no behavioral changes from moving sponsored site eligibility and visit checks into a shared component.",
    "No behavioral changes."]],
]);

// Keep the allowlist narrow. Generic build definitions, dependency manifests,
// patches and generated resources can change what actually ships.
const developerFiles = [
  /^tools\/(?:cr|recipes)\/.+\.py$/,
  /^tools\/perf\/(?:components|tests)\/.+\.py(?:\.uv\.lock)?$/,
  /^tools\/perf\/profiles\/[^/]+\.zip\.(?:sha1|sizes)$/,
  /^infra\/(?:bots|config\/builders)\/.+\.py$/,
  /^infra\/config\/generated\/builders\/.+\.json$/,
  /^build\/(?:commands\/lib|isolate\/generator)\/.+\.[jt]s$/,
  /^(?:script\/(?:audit_deps|create-dist|lib\/l10n\/grd_utils)|build\/mac\/download_hermetic_xcode|chromium_src\/tools\/licenses\/licenses)\.py$/,
  /^(?:\.github\/CODEOWNERS|PRESUBMIT\.py|jest\.config\.[jt]s)$/,
  /^(?:patches\/build-create_pyz\.py\.patch|rewrite\/build\/create_pyz\.py\.yaml)$/,
];

function fileKind(path) {
  if (/^(?:docs?\/.+\.(?:md|rst)|(?:README|CONTRIBUTING|CODE_OF_CONDUCT)\.md)$/.test(path)
    || /\/README\.md$/.test(path)) return "documentation";
  if (/(?:^|\/)(?:tests?|__tests__)\/.+\.(?:cc|h|py|[jt]sx?|json)$/.test(path)
    || /_(?:unit|browser|interactive_ui)?test\.cc$|_test\.py$|\.(?:test|spec)\.[jt]sx?$/.test(path)) return "tests";
  if (developerFiles.some((pattern) => pattern.test(path))) return "tools";
  return null;
}

function completePaths(pr) {
  const paths = pr.file_paths;
  if (!Array.isArray(paths) || !paths.length || paths.length !== pr.changed_files_count
    || new Set(paths).size !== paths.length) return false;
  // Legacy rows stored the exact total before completeness flags existed.
  // Missing flags on those rows are distinct from an explicit failed read.
  if (pr.file_evidence_complete !== undefined || pr.files_truncated !== undefined) {
    if (pr.file_evidence_complete !== true || pr.files_truncated !== false) return false;
  }
  if ([pr.observed_files_count, pr.reported_files_count].some((count) => count !== undefined && count !== paths.length)) {
    return false;
  }
  return paths.every((path) => typeof path === "string" && path === path.trim()
    && !/[\\\r\n]/.test(path) && path.split("/").every((part) => part && part !== "." && part !== ".."));
}

const excluded = /\b(?:revert(?:s|ed)?|backport|uplift)\b/i;
const mobile = /\b(?:android|ios|mobile)\b/i;
const releaseNote = /^release[- /]notes?[/:-]include$/i;
const mobilePath = /(?:^|[/_])(?:android|ios|mobile)[/_.]|\.(?:java|kt|swift)\b/i;

function matchesMerge(pr, [sha, count]) {
  return pr.merge_commit_sha === sha && pr.changed_files_count === count
    && (pr.build_evidence?.merge_sha == null || pr.build_evidence.merge_sha === sha);
}

export function sourceOnlyReason(pr) {
  if (!pr || !completePaths(pr)) return null;
  const labels = pr.labels ?? [];
  const related = pr.related_prs ?? [];
  if (!Array.isArray(labels) || !Array.isArray(related)) return null;
  if (excluded.test(pr.title) || /\brevert(?:s|ed)?\b/i.test(pr.body_excerpt)
    || pr.revert_pr_numbers?.length
    || related.some((row) => excluded.test(row?.title) || mobile.test(row?.title))
    || labels.some((label) => excluded.test(label) || releaseNote.test(label))) {
    return null;
  }
  const scope = reviewedBlocker(pr);
  if (scope?.kind === "code") return scope.reason;
  const diff = reviewedDiffs.get(pr.pr_number);
  if (diff) {
    const [sha, paths, reason, authorNote] = diff;
    if (!matchesMerge(pr, [sha, paths.length]) || !paths.every((path) => pr.file_paths.includes(path))
      || (authorNote && (typeof pr.body_excerpt !== "string" || !pr.body_excerpt.includes(authorNote)))) return null;
    return reason;
  }
  if (pr.file_paths.some((path) => /\.(?:mojom|webidl|idl)\b/i.test(path))) return null;
  const removal = androidRemovals.get(pr.pr_number);
  if (removal) {
    if (!matchesMerge(pr, removal) || typeof pr.body_excerpt !== "string" || !pr.body_excerpt.includes(removal[2])
      || !pr.file_paths.every((path) => /^(?:android|browser\/ui\/android|build\/android)\//.test(path))) return null;
    return removal[3];
  }
  if (mobile.test(pr.title) || labels.some((label) => mobile.test(label))
    || pr.file_paths.some((path) => mobilePath.test(path)
      && !(pr.pr_number === 42630 && path === "build/ios/stage_swiftmodule.py"))) return null;

  const move = targetMoves.get(pr.pr_number);
  if (move) {
    if (!matchesMerge(pr, move) || !/^\[componentisation\]/.test(pr.title)
      || !pr.file_paths.every((path) => /\/(?:BUILD\.gn|sources\.gni|config\.gni)$/.test(path))) return null;
    return "The author describes a build target reorganization. Only GN build definitions changed.";
  }
  const entry = reviewed.get(pr.pr_number);
  if (entry) return matchesMerge(pr, entry) ? entry[2] : null;

  const kinds = new Set(pr.file_paths.map(fileKind));
  if (kinds.has(null)) return null;
  if (kinds.size === 1 && kinds.has("documentation")) return "Every changed file is documentation.";
  if (kinds.size === 1 && kinds.has("tests")) return "Every changed file belongs to the test suite.";
  if (!kinds.has("tools")) return "The complete file list contains only tests and documentation.";
  return "The complete file list is limited to development tooling and its supporting files.";
}
