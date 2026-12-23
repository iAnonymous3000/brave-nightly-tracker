// @vitest-environment node
import { readFileSync } from "node:fs";
import { validatePlatforms } from "../../scripts/platform-results.mjs";
import { fetchPlatformMetadata, platformAsset, platformMatrix } from "../../scripts/platform-package.mjs";
import { browserEnvironment } from "../../scripts/platform-browser.mjs";
import { assertionBinding } from "./test-plan.js";
import { platformPlan, readPlatformReport } from "./platform-report.js";

const version = "v1.104.16";
const chromium = "160.0.8195.60";
const proof = {
  version, browser_sha: "a".repeat(40), tag_sha: "b".repeat(40), merge_sha: "c".repeat(40), status: "included",
  release_url: "https://github.com/brave/brave-browser/releases/tag/" + version,
  published_at: "2026-12-22T17:17:31Z", checked_at: "2026-12-22T18:00:00Z",
  release_platforms: ["Linux", "macOS", "Windows"],
};
const now = new Date("2026-12-22T20:00:00Z");
const snapshot = {
  generated_at: "2026-12-22T17:59:59Z", batch_id: "batch-12",
  prs: [{ merge_commit_sha: proof.merge_sha, build_evidence: proof }],
};
const archive = (name) => {
  return {
    name, digest: "sha256:" + "e".repeat(64), size: 123456789, state: "uploaded",
    browser_download_url: "https://github.com/brave/brave-browser/releases/download/" + version + "/" + name,
  };
};
const mac = archive("Brave-Browser-Nightly-arm64.pkg");
const win = { ...archive("brave-" + version + "-win32-x64.zip"), digest: "sha256:" + "f".repeat(64) };
const metadata = {
  draft: false, name: "Nightly " + version + " (Chromium " + chromium + ") \n",
  html_url: proof.release_url, published_at: proof.published_at, tag_name: version, assets: [mac, win],
};

function raw(platform = "macOS", prs = []) {
  return {
    schema: 1, batch_id: snapshot.batch_id, platform, arch: platform === "macOS" ? "arm64" : "x64",
    version, tag_sha: proof.tag_sha, browser_sha: proof.browser_sha, chromium_version: chromium,
    checked_at: "2026-12-22T19:00:00Z", sha256: "e".repeat(64), run_id: "123", attempt: "2",
    results: platformPlan(platform, prs, proof).map((spec) => ({
      id: spec.id, locale: spec.locale, binding: assertionBinding(spec), flag_id: spec.flagId ?? null,
      baseline: spec.action.startsWith("recap-") ? "absent" : "present",
      positive: spec.flag ? "present" : null, negative: spec.flag ? "absent" : null,
      enabled: spec.setting ? false : null,
    })),
  };
}

const read = (r) => readPlatformReport(r, proof, snapshot.batch_id, now);

test.each([["macOS", mac, 6], ["Windows", win, 9]])("exact %s public archive and assertion scope", async (platform, asset, count) => {
  const fetchImpl = vi.fn(async () => Response.json(metadata));
  const released = await fetchPlatformMetadata(snapshot, "private-test-token", fetchImpl);
  expect(JSON.stringify(released)).not.toContain("private-test-token");
  expect(released.batch_id).toBe(snapshot.batch_id);
  const checked = platformAsset(snapshot, platform, released);
  expect(fetchImpl.mock.calls[0][0]).toBe("https://api.github.com/repos/brave/brave-browser/releases/tags/" + version);
  expect(fetchImpl.mock.calls[0][1]).toMatchObject({ headers: { Authorization: "Bearer private-test-token" }, redirect: "error" });
  expect(checked).toMatchObject({ asset_url: asset.browser_download_url, chromium_version: chromium, size: asset.size });
  const report = read(raw(platform));
  expect(report.runUrl).toBe("https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/123/attempts/2");
  expect(report.checks).toHaveLength(count);
  expect(report.checks.filter((c) => c.locale === "fr-FR")).toHaveLength(count - 6);
  expect(report.checks.find((c) => c.id === "pinned-tabs")).toMatchObject({ platform, status: "setting" });
  expect(report.checks.find((c) => c.id === "recap-menu")).toMatchObject({ platform, status: "flag" });
});

test.each([
  { draft: true }, { name: "Release " + version }, { published_at: proof.checked_at },
  { tag_name: "v1.104.15" }, { html_url: "https://example.org/" }, { assets: [win] }, { assets: [mac, mac] },
  { assets: [archive("brave-" + version + "-darwin-arm64.zip")] },
  { assets: [archive("Brave-Browser-Nightly-x64.pkg")] }, { assets: [{ ...mac, browser_download_url: win.browser_download_url }] },
  { assets: [{ ...mac, state: "draft" }] }, { assets: [{ ...mac, size: 0 }] },
  { assets: [{ ...mac, digest: "sha256:" + "0".repeat(64) }] }, { assets: [{ ...mac, digest: null }] },
])("reject substituted release or archive %#", async (changes) => {
  expect(() => platformAsset(snapshot, "macOS", { ...metadata, ...changes })).toThrow();
});

test("a reviewed, included build must list the platform", () => {
  const entry = { ...proof, release_platforms: ["Linux"] };
  expect(() => platformAsset({ ...snapshot, prs: [{ ...snapshot.prs[0], build_evidence: entry }] }, "macOS", metadata)).toThrow();
});

test.each([
  { platform: "Linux" }, { arch: "x64" }, { version: "v1.104.14" }, { tag_sha: "d".repeat(40) },
  { browser_sha: "f".repeat(40) }, { sha256: "0".repeat(64) }, { batch_id: "other" }, { chromium_version: "160" },
  { run_id: "self" }, { attempt: 0 }, { schema: 3 }, { extra: "secret" },
  { checked_at: "2026-12-22T17:59:59Z" }, { checked_at: "2026-12-23T00:00:00Z" },
  { results: null }, { results: [] }, { results: raw("Windows").results },
])("reader rejects stale provenance and extraneous report fields %#", (change) => {
  expect(read({ ...raw(), ...change })).toBeNull();
});

test("reports expire and cannot move between operating systems, locales, assertions or attempts", () => {
  const report = raw("Windows");
  expect(readPlatformReport(report, proof, snapshot.batch_id, new Date("2026-12-24T07:00:01Z"))).toBeNull();
  expect(readPlatformReport(report, { ...proof, release_platforms: ["macOS"] }, snapshot.batch_id, now)).toBeNull();
  for (const mutation of [
    { id: "welcome" }, { locale: "en-US" }, { binding: raw().results[0].binding }, { baseline: "passed" },
    { flag_id: "unreviewed" }, { label: "unreviewed output" },
  ]) {
    const test = structuredClone(report);
    Object.assign(test.results.at(-1), mutation);
    expect(read(test)).toBeNull();
  }
  report.results[4].negative = "present";
  expect(read(report).checks[4].status).toBe("inconclusive");
});

test("browser environments exclude parent credentials and real profile locations", () => {
  vi.stubEnv("GITHUB_TOKEN", "synthetic-marker");
  vi.stubEnv("SystemRoot", "windows");
  try {
    for (const platform of ["Windows", "macOS"]) {
      const env = browserEnvironment("test-root", platform);
      expect(JSON.stringify(env)).not.toContain("synthetic-marker");
      expect(env.USERPROFILE ?? env.HOME).toBe("test-root");
      expect(env.TMPDIR ?? env.TEMP).toBe("test-root");
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

test("only a separate main job may publish the two validated platform reports", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/platform-checks.yml", import.meta.url), "utf8");
  const [resolve, check, publish] = workflow.split(/\n {2}(?:check|publish):/);
  expect(resolve).toContain("workflow_dispatch:");
  expect(resolve).toContain("cron:");
  expect(resolve).toContain("GITHUB_TOKEN: ${{ github.token }}");
  expect(resolve).not.toContain("contents: write");
  expect(resolve).not.toContain("npm ci");
  expect(check.match(/persist-credentials: false/g)).toHaveLength(2);
  expect(check).toContain("npm ci --ignore-scripts");
  expect(check).not.toMatch(/contents: write|secrets\.|github\.token|git push/);
  expect(publish).toContain("github.ref == 'refs/heads/main'");
  expect(publish).toContain("node scripts/platform-checks.mjs collect");
  expect(check).toContain("needs.resolve.outputs.runnable == 'true'");
  expect(check).toContain("fromJSON(needs.resolve.outputs.matrix)");
  expect(check).toContain("if: success()");
  expect(publish).toContain("!cancelled() && needs.resolve.result == 'success'");
  expect(publish).toContain("steps.mac.outcome");
  expect(publish).toContain("steps.windows.outcome");
  expect(publish).toContain("for report in data/platforms/macOS.json data/platforms/Windows.json");
  expect(publish).toContain('git add -- "$report"');
  expect(publish).not.toContain("--force");
});

const candidate = (number, title, file, changes = {}) => {
  const merge = number.toString(16).padStart(40, "0");
  return {
    pr_number: number, title, file_paths: [file], labels: [], file_evidence_complete: true,
    merge_commit_sha: merge, build_evidence: { ...proof, merge_sha: merge }, ...changes,
  };
};
const wording = { body_excerpt: 'Changed from "Open links" to "Open links in a new tab".' };
const future = [
  candidate(50101, "Update a Settings label", "app/brave_settings_strings.grdp", wording),
  candidate(50102, "Update a New Tab heading", "app/brave_new_tab_strings.grdp", wording),
  candidate(50103, "Update a Leo label", "app/ai_chat_strings.grdp", wording),
  candidate(50104, "Add kBraveNewTabFeature feature flag", "browser/about_flags.cc"),
  candidate(50105, 'Add "Share pinned tabs" toggle', "browser/resources/settings/brave_appearance_page/tabs.html.ts"),
  candidate(50106, 'Show "Always use tabs" setting', "browser/resources/settings/brave_content_page/content.html"),
  candidate(50107, 'Introduce "Remember tabs" switch', "browser/resources/settings/getting_started_page/main.ts"),
];
const generated = (platform, rows) => platformPlan(platform, rows, proof).filter((spec) => spec.generated);
const readFuture = (report, rows) => readPlatformReport(report, proof, snapshot.batch_id, now, rows);
const futureReport = (platform, rows) => ({ ...raw(platform, rows), schema: 2 });

test.each([["macOS", 6], ["Windows", 9]])("new portable English-only checks extend %s without changing legacy scope", (platform, fixed) => {
  const specs = generated(platform, future);
  expect(specs.map((spec) => spec.action)).toEqual(["settings-label", "newtab-label", "leo-label", "flag-entry",
    "appearance-switch", "content-switch", "get-started-switch"]);
  expect(specs.every((spec) => spec.locale === "en-US" && spec.platform === platform
    && !spec.fixture && !spec.flag && !spec.flagId)).toBe(true);
  const report = readFuture(futureReport(platform, future), [...future].reverse());
  expect(report.checks).toHaveLength(fixed + future.length);
  expect(report.generatedCount).toBe(7);
  expect(report.checks[fixed]).toMatchObject({ id: "settings-label-50101", prNumbers: [50101],
    status: "default", merges: { 50101: future[0].merge_commit_sha } });
  expect(report.checks[fixed + 3]).toMatchObject({ status: "listed", expected: "brave-new-tab-feature" });
  expect(report.checks[fixed + 3].description).toContain(platform + " flags page");
  expect(report.checks.at(-1).status).toBe("setting");
  expect(readFuture(raw(platform), future).checks).toHaveLength(fixed);
  expect(readFuture(raw(platform, future), future)).toBeNull();
});

test.each([
  { title: "[Linux] Rename a Settings label" }, { labels: ["OS/Linux"] },
  { body_excerpt: wording.body_excerpt + " Linux only." },
  { file_paths: ["browser/linux/brave_settings_strings.grdp"] },
  { file_paths: ["app/brave_settings_strings.grdp", "browser/foo_linux.cc"] },
  { file_paths: ["app/brave_settings_strings.grdp", "app/brave_new_tab_strings.grdp"] },
  { file_paths: ["app/unrelated.txt"] }, { labels: ["no-browser-changes"] },
  { files_truncated: true }, { file_evidence_complete: false },
  { title: 'Rename label from "Valid" to "Unsafe"' },
  { body_excerpt: 'from "First" to "button[open]"' },
  { body_excerpt: 'from "First" to "https://example.invalid/"' },
  { title: "Revert label edit" }, { title: "[Android] Update a Settings label" },
  { title: "Update import label", file_paths: ["app/brave_welcome_page_strings.grdp"] },
  { title: "Expose brave-test-linux flag", file_paths: ["browser/about_flags.cc"] },
  { title: "Add kBraveLinuxFeature flag", file_paths: ["browser/about_flags.cc"] },
  { title: "[Desktop] Expose brave-test#x flag", file_paths: ["browser/about_flags.cc"] },
  { merge_commit_sha: "0".repeat(40) }, { build_evidence: null },
])("skip OS-specific, unsafe, fixture or uncertain desktop cases %#", (changes) => {
  for (const platform of ["macOS", "Windows"]) {
    expect(generated(platform, [{ ...future[0], ...changes }])).toEqual([]);
  }
});

test.each([
  { status: "after" }, { status: "unknown" }, { merge_sha: "1".repeat(40) },
  { tag_sha: "2".repeat(40) }, { browser_sha: "3".repeat(40) }, { checked_at: "2026-12-22T18:00:01Z" },
  { release_platforms: ["Linux"] },
])("eligible cases require this exact release proof %#", (changes) => {
  const pr = { ...future[0], build_evidence: { ...future[0].build_evidence, ...changes } };
  for (const platform of ["macOS", "Windows"]) expect(generated(platform, [pr])).toEqual([]);
});

test("the complete publication suppresses reverts before platform selection", () => {
  const pr = { ...future[0], build_evidence: { ...future[0].build_evidence, release_platforms: ["Linux", "Windows"] } };
  expect(generated("Windows", [pr])).toHaveLength(1);
  expect(generated("macOS", [pr])).toHaveLength(0);
  const revert = candidate(50109, "[Linux] Revert rename", "unrelated.cc", { body_excerpt: "Reverts #50101" });
  expect(generated("Windows", [pr, revert])).toEqual([]);
  expect(readFuture(futureReport("Windows", [pr]), [pr, revert])).toBeNull();
});

test("require all bound observations, preserving incomplete evidence instead of claiming absence", () => {
  const r = futureReport("macOS", future);
  expect(readFuture(r, [])).toBeNull();
  expect(readFuture(r, [...future, future[0]])).toBeNull();
  expect(readFuture(r, [...future.slice(1), { ...future[0], body_excerpt: 'from "Old" to "Other"' }])).toBeNull();
  expect(readFuture(futureReport("macOS", []), future)).toBeNull();
  r.results.at(-1).baseline = "inconclusive";
  r.results.at(-1).enabled = null;
  expect(readFuture(r, future).checks.at(-1).status).toBe("inconclusive");
  r.results.at(-1).binding = assertionBinding(generated("Windows", future).at(-1));
  expect(readFuture(r, future)).toBeNull();
});

const workflowRun = { id: "123", attempt: "2" };
const onlyWindows = {
  ...snapshot, prs: [{ ...snapshot.prs[0], build_evidence: { ...proof, release_platforms: ["Android", "Linux", "Windows"] } }],
};
const resolved = (feed, assets) => fetchPlatformMetadata(feed, "read-only", async () => Response.json({ ...metadata, assets }));
const completed = (platform) => ({
  ...raw(platform), schema: 2, sha256: (platform === "macOS" ? mac : win).digest.slice(7),
});

test("a Windows-only checkpoint skips missing macOS and still accepts Windows", async () => {
  for (const source of [onlyWindows, snapshot]) {
    const release = await resolved(source, [win]);
    expect(release.platforms).toEqual({ macOS: "unavailable", Windows: "available" });
    expect(platformMatrix(release)).toEqual([{ platform: "Windows", os: "windows-2025" }]);
    const load = vi.fn(completed);
    expect(await validatePlatforms(source, release, workflowRun, load, now)).toEqual({
      accepted: [completed("Windows")], rejected: [],
    });
    expect(load).toHaveBeenCalledExactlyOnceWith("Windows");
  }
});

test("late uploads wait for a new checkpoint and unavailable architectures create no test jobs", async () => {
  const late = await resolved(onlyWindows, [win, mac]);
  expect(late.platforms.macOS).toBe("awaiting-scan");
  expect(late.assets).toEqual([win]);
  expect(() => platformAsset(onlyWindows, "macOS", late)).toThrow();
  expect(platformMatrix(await resolved(snapshot, []))).toEqual([]);
  const ready = await resolved(snapshot, [mac]);
  expect(platformMatrix(ready)).toEqual([{ platform: "macOS", os: "macos-15" }]);
  expect((await validatePlatforms(snapshot, ready, workflowRun, completed, now)).accepted).toEqual([completed("macOS")]);
});

test("invalid metadata fails its own job while keeping independently verified assets", async () => {
  const bad = await resolved(snapshot, [mac, { ...win, digest: null }]);
  expect(bad.platforms).toEqual({ macOS: "available", Windows: "invalid" });
  expect(platformMatrix(bad)).toHaveLength(2);
  expect(bad.assets).toEqual([mac]);
  await expect(resolved(snapshot, [mac, { ...win, digest: mac.digest }])).rejects.toThrow("Duplicate");
  await expect(fetchPlatformMetadata(snapshot, "read-only", async () => Response.json({ ...metadata, draft: true, assets: [] })))
    .rejects.toThrow("checkpoint");
  await expect(validatePlatforms(snapshot, { ...bad, batch_id: "other" }, workflowRun, completed, now))
    .rejects.toThrow("advanced");
});

test.each(["macOS", "Windows"])("a failed or substituted %s artifact never authorizes or suppresses its sibling", async (failed) => {
  const other = failed === "macOS" ? "Windows" : "macOS";
  const release = await resolved(snapshot, [mac, win]);
  for (const change of [
    null, { platform: other }, { attempt: "12" }, { run_id: "12" }, { batch_id: "other" },
    { sha256: completed(other).sha256 }, { chromium_version: "160.0.8195.19" },
    { results: completed(failed).results.map((row) => ({ ...row, baseline: "inconclusive", enabled: null })) },
  ]) {
    const result = await validatePlatforms(snapshot, release, workflowRun, async (platform) => {
      if (platform !== failed) return completed(platform);
      if (!change) throw new Error("No artifact");
      return { ...completed(platform), ...change };
    }, now);
    expect(result).toEqual({ accepted: [completed(other)], rejected: [failed] });
  }
});
