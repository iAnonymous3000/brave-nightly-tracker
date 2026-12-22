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

const excluded = /\b(?:revert(?:s|ed)?|backport|uplift|android|ios|mobile)\b/i;

export function sourceOnlyReason(pr) {
  if (!pr || !completePaths(pr)) return null;
  if (excluded.test(pr.title) || /\brevert(?:s|ed)?\b/i.test(pr.body_excerpt)
    || pr.revert_pr_numbers?.length
    || (pr.related_prs && (!Array.isArray(pr.related_prs) || pr.related_prs.some((row) => excluded.test(row?.title))))
    || (pr.labels && (!Array.isArray(pr.labels) || pr.labels.some((label) => excluded.test(label)
      || /^release[- /]notes?[/:-]include$/i.test(label))))
    || pr.file_paths.some((path) => /(?:^|[/_])(?:android|ios|mobile)[/_.]|\.(?:mojom|webidl|idl|java|kt|swift)\b/i.test(path))) {
    return null;
  }
  const entry = reviewed.get(pr.pr_number);
  if (entry) {
    const [sha, count, reason] = entry;
    return pr.merge_commit_sha === sha && pr.changed_files_count === count ? reason : null;
  }

  const kinds = new Set(pr.file_paths.map(fileKind));
  if (kinds.has(null)) return null;
  if (kinds.size === 1 && kinds.has("documentation")) return "Every changed file is documentation.";
  if (kinds.size === 1 && kinds.has("tests")) return "Every changed file belongs to the test suite.";
  if (!kinds.has("tools")) return "The complete file list contains only tests and documentation.";
  return "The complete file list is limited to development tooling and its supporting files.";
}
