import { now, hour } from "../../tests/e2e/feed.js";
import { generatedBatch } from "../../tests/e2e/runtime-feed.js";
import { availabilityGroup, readRuntimeReport } from "./availability.js";
import { planImport, reviewViews } from "./review-queue.js";
import { buildTestPlan, recipeFor, testBinding, MAX_GENERATED } from "./test-plan.js";
import { probeFlagEntry, probeLabel, probeNamedSwitch } from "../../scripts/probes/labels.mjs";
import { sanitizeScheduledScanArtifact } from "./scheduled-scan.js";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => vi.useRealTimers());

function labelPr(overrides = {}) {
  const example = generatedBatch().prs.find((row) => row.pr_number === 14);
  return {
    ...example, pr_number: 70891, title: "Update a Settings label",
    file_paths: ["app/brave_settings_strings.grdp"],
    body_excerpt: 'Changed from "Open links" to "Open links in a new tab".',
    ...overrides,
  };
}

function read(feed) {
  return readRuntimeReport(feed.runtime_report, feed.prs.find((p) => p.pr_number === 10).build_evidence,
    feed.batch_id, new Date(), feed.prs);
}

test("a previously unseen merge creates a new literal check without editing the catalog", async () => {
  const pr = labelPr();
  const [spec] = buildTestPlan([pr]);
  expect(spec).toMatchObject({
    id: "settings-label-70891", expected: "Open links in a new tab", previous: "Open links",
    action: "settings-label", platform: "Linux", merges: { 70891: pr.merge_commit_sha },
  });
  const page = {
    goto: vi.fn(), close: vi.fn(async () => {}), url: () => "chrome://settings/",
    getByText: vi.fn((text) => ({
      waitFor: vi.fn(), count: () => Number(text === spec.expected), innerText: () => text,
    })),
  };
  const context = { newPage: () => page };
  expect((await probeLabel(context, spec)).state).toBe("present");
  expect(page.getByText).toHaveBeenCalledWith(spec.expected, { exact: true });
  expect(page.getByText).toHaveBeenCalledWith(spec.previous, { exact: true });
  expect(page.goto).toHaveBeenCalledWith("chrome://settings/", expect.any(Object));
  page.getByText = () => ({ waitFor: vi.fn(), count: () => 1, innerText: () => spec.expected });
  expect((await probeLabel(context, spec)).state).toBe("inconclusive");
});

test.each([
  { body_excerpt: 'from "before" to "https://example.invalid/"' },
  { body_excerpt: 'from "before" to "button[disabled]"' },
  { body_excerpt: 'from "before" to "after" from "one" to "two"' },
  { body_excerpt: 'from "same" to "same"' }, { body_excerpt: "" },
  { body_excerpt: 'from "before" to "after\\nextra"' },
  { title: "[iOS] Rename Settings label" }, { title: "Revert update to label" },
  { title: "Uplift Settings title" }, { title: "[Android] Change the title" },
  { file_paths: ["app/brave_settings_strings.grdp.test"] }, { file_paths: [] },
  { labels: ["no-browser-changes"] },
])("does not execute ambiguous, unsafe or unrelated change metadata %j", (changes) => {
  expect(recipeFor(labelPr(changes))).toBeNull();
});

test("a new matching action tests only its supported platform and identical actions share a browser check", () => {
  const one = labelPr({
    title: "[AI Chat] Only open the @ and / menus for typed triggers",
    file_paths: ["components/ai_chat/resources/page/components/filter_menu/query.ts"],
  });
  const two = { ...one, pr_number: 70892, merge_commit_sha: "4".repeat(40),
    build_evidence: { ...one.build_evidence, merge_sha: "4".repeat(40) } };
  const plan = buildTestPlan([two, one]);
  expect(plan).toHaveLength(1);
  expect(plan[0].id).toBe("leo-triggers");
  expect(Object.keys(plan[0].merges)).toEqual(["70891", "70892"]);
  expect(testBinding(plan[0])).toBe(testBinding(buildTestPlan([one, two])[0]));
  expect(buildTestPlan([{ ...one, file_paths: ["browser/misc.cc"] }])).toEqual([]);
  expect(buildTestPlan([{ ...one, build_evidence: { ...one.build_evidence, release_platforms: ["Android"] } }])).toEqual([]);
  expect(buildTestPlan([{ ...one, merge_commit_sha: two.merge_commit_sha }])).toEqual([]);
  expect(buildTestPlan([{ ...one, build_evidence: { ...one.build_evidence, status: "after" } }])).toEqual([]);
  expect(buildTestPlan([one, { ...two, title: "Revert UI change", body_excerpt: "Reverts #70891" }])).toEqual([]);
});

test("bounded generation, even for a flood of different label changes", () => {
  const pr = labelPr();
  const rows = Array.from({ length: MAX_GENERATED + 4 }, (_, i) => ({ ...pr, pr_number: i + 1 }));
  expect(buildTestPlan(rows)).toHaveLength(MAX_GENERATED);
});

test.each(["missing", "duplicated", "swapped", "new text", "different SHA", "different platform", "different version",
  "wrong Android API", "wrong Android digest", "no Android package", "wrong flag", "stale"])("rejects %s evidence", (error) => {
  const feed = generatedBatch();
  const data = feed.runtime_report, results = data.generated;
  const pr = feed.prs.find((row) => row.pr_number === 14);
  if (error === "missing") results.pop();
  if (error === "duplicated") results[1] = { ...results[0] };
  if (error === "swapped") results[1].binding = results[0].binding;
  if (error === "new text") pr.body_excerpt = pr.body_excerpt.replace("bookmarks", "history");
  if (error === "different SHA") pr.build_evidence.merge_sha = pr.merge_commit_sha = "1".repeat(40);
  if (error === "different platform") pr.build_evidence.release_platforms = ["Android"];
  if (error === "different version") data.android.version = "v1.100.1";
  if (error === "wrong Android API") data.android.api = 33;
  if (error === "wrong Android digest") data.android.sha256 = data.sha256;
  if (error === "no Android package") delete data.android;
  if (error === "wrong flag") results[0].flag_id = "fake-id";
  if (error === "stale") vi.setSystemTime(now + 37 * hour);
  expect(read(feed)).toBeNull();
});

test("an emulator failure cannot hide valid desktop evidence or create Android positives", () => {
  const feed = generatedBatch();
  delete feed.runtime_report.android;
  feed.runtime_report.generated.find((result) => result.id === "android-icon").baseline = "inconclusive";
  const plan = planImport(sanitizeScheduledScanArtifact(feed), { records: [], pending: [], scanHistory: [], warnings: [] });
  const view = reviewViews(plan.records, plan.coverage);
  expect(view.all.find((pr) => pr.pr_number === 10).availability.status).toBe("inconclusive");
  expect(view.all.find((pr) => pr.pr_number === 14).availability.status).toBe("setup");
  expect(view.runtime.generatedCount).toBe(2);
});

test("a flag independent fix requires all three conditions", () => {
  const feed = generatedBatch();
  const pr = feed.prs.find((row) => row.pr_number === 14);
  pr.title = "Reset pinned tabs regardless of the shared pinned tabs flag";
  pr.file_paths = ["browser/ui/tabs/pinned_tab_reset_utils.cc"];
  const spec = buildTestPlan(feed.prs).find((test) => test.id === "tab-reset");
  const observation = feed.runtime_report.generated[1];
  Object.assign(observation, {
    binding: testBinding(spec), id: spec.id, flag_id: spec.flagId, positive: "present", negative: "present",
  });
  const verdict = () => read(feed).checks.find((item) => item.id === "tab-reset").status;
  expect(verdict()).toBe("default");
  observation.negative = "absent";
  expect(verdict()).toBe("inconclusive");
});

test.each([
  ["[AI Chat] Never open the @ and / menus for typed triggers", "app/filter_menu/query.ts"],
  ["[AI Chat] Open menus for typed triggers for Windows", "app/filter_menu/query.ts"],
  ["[Linux] Support brave://recap WebUI", "browser/ui/webui/brave_recap/brave_recap_ui.cc"],
  ["[Windows] Add the Spaces button", "browser/ui/views/frame/brave_tab_strip_region_view.cc"],
  ["Remove the Spaces button", "browser/ui/views/frame/brave_tab_strip_region_view.cc"],
  ["Hide the Spaces button on Linux", "browser/ui/views/frame/brave_tab_strip_region_view.cc"],
  ["Prevent reset pinned tabs when using Ctrl+W", "browser/ui/tabs/pinned_tab_reset_utils.cc"],
  ["[ads] Remove conversion events panel", "components/brave_ads/browser/resources/components/conversions.tsx"],
])("does not merge opposite intent or unsupported platform with a passing action for %s", (title, path) => {
  expect(recipeFor(labelPr({ title, file_paths: [path] }))).toBeNull();
});

test("ambiguous surfaces never select the first match", () => {
  expect(recipeFor(labelPr({ file_paths: ["app/brave_settings_strings.grdp", "app/brave_new_tab_strings.grdp"] }))).toBeNull();
});

test("a later local edit to one PR cannot erase independent observations", () => {
  const plan = planImport(generatedBatch(), { records: [], pending: [], scanHistory: [], warnings: [] });
  const row = plan.records.find((pr) => pr.pr_number === 14);
  row.title = "Reword import step";
  row.merge_commit_sha = "9".repeat(40);
  const results = reviewViews(plan.records, plan.coverage);
  expect(results.runtime.checks).toHaveLength(8);
  expect(results.all.find((pr) => pr.pr_number === 10).availability.status).toBe("default");
  expect(results.all.find((pr) => pr.pr_number === 14).availability).toBeNull();
  expect(results.runtime.checks.find((check) => check.id === "welcome-import-14").prNumbers).toEqual([]);
});

test("a new Settings switch uses its literal label, a fixed page and one matching enabled control", async () => {
  const file_paths = ["browser/resources/settings/brave_appearance_page/tabs.html.ts"];
  const [spec] = buildTestPlan([labelPr({ title: 'Add "Shared pinned tabs" toggle', file_paths })]);
  expect(spec).toMatchObject({ action: "appearance-switch", expected: "Shared pinned tabs", setting: true });
  const evaluateAll = vi.fn().mockResolvedValueOnce([false]).mockResolvedValueOnce([false, false]).mockResolvedValueOnce([null]);
  const page = {
    goto: vi.fn(), close: vi.fn(async () => {}), url: () => "chrome://settings/appearance",
    locator: () => ({ first: () => ({ waitFor: vi.fn() }), evaluateAll }),
  };
  const context = { newPage: () => page };
  expect(await probeNamedSwitch(context, spec)).toMatchObject({ state: "present", enabled: false });
  expect(evaluateAll).toHaveBeenCalledWith(expect.any(Function), "Shared pinned tabs");
  expect((await probeNamedSwitch(context, spec)).state).toBe("inconclusive");
  expect((await probeNamedSwitch(context, spec)).state).toBe("inconclusive");
  expect(recipeFor(labelPr({ title: 'Add "Run script()" switch', file_paths: ["other.js"] }))).toBeNull();
});

test.each([
  ["android-onboard-menu", "Add menu customization step to Android onboarding",
    "android/firstrun/BraveAppearanceCustomizerActivity.java", "absent", "skipped"],
  ["android-onboard-toolbar", "Add toolbar shortcut customization step to Android onboarding",
    "android/firstrun/BraveAppearanceCustomizerActivity.java", "inconclusive", "inconclusive"],
  ["android-sync-flag", "[Android] Add kBraveAndroidSyncPasswordsInProfileStore feature flag",
    "browser/about_flags.cc", "present", "listed"],
])("Android scope is preserved for %s", (id, title, path, baseline, expected) => {
  const feed = generatedBatch();
  Object.assign(feed.prs.find((row) => row.pr_number === 10), { title, file_paths: [path] });
  const spec = buildTestPlan(feed.prs).find((item) => item.id === id);
  Object.assign(feed.runtime_report.generated[0], { id, baseline, binding: testBinding(spec) });
  const report = read(feed);
  const result = report.checks.find((item) => item.id === id);
  expect(result.status).toBe(expected);
  expect(availabilityGroup({ ...result, runUrl: report.runUrl })).toBe("limited");
});

test.each(["Add kBraveNewTabFeature feature flag", "Expose brave-new-tab-feature flag to brave://flags"])(
  "generates a read-only flags check for %s", async (title) => {
    const [spec] = buildTestPlan([labelPr({ title, file_paths: ["browser/about_flags.cc"] })]);
    expect(spec).toMatchObject({ action: "flag-entry", expected: "brave-new-tab-feature", listing: true });
    expect(spec.flagId).toBeUndefined();
    const evaluateAll = vi.fn().mockResolvedValueOnce([true]).mockResolvedValueOnce([false]).mockResolvedValueOnce([true, true]);
    const page = {
      goto: vi.fn(), close: vi.fn(async () => {}), url: () => "chrome://flags/",
      locator: () => ({ first: () => ({ waitFor: vi.fn() }), evaluateAll }),
    };
    const context = { newPage: () => page };
    expect((await probeFlagEntry(context, spec)).state).toBe("present");
    expect(page.goto).toHaveBeenCalledWith("chrome://flags/", expect.any(Object));
    expect(evaluateAll).toHaveBeenCalledWith(expect.any(Function), "brave-new-tab-feature");
    expect((await probeFlagEntry(context, spec)).state).toBe("inconclusive");
    expect((await probeFlagEntry(context, spec)).state).toBe("inconclusive");
  });

test.each(["Add kBraveAndroidFeature flag", "Enable brave-my-feature flag", "Expose brave-test#x flag",
  "Add brave-test flag on Windows", "Remove brave-experiment flag"])("rejects ambiguous flag entry %s", (title) => {
  expect(recipeFor(labelPr({ title, file_paths: ["browser/about_flags.cc"] }))).toBeNull();
});

test("a check cannot inherit a prior outcome if its conditions change", () => {
  const [spec] = buildTestPlan([labelPr()]);
  for (const change of [{ fixture: "screen-lock" }, { independent: true }, { conditional: true },
    { listing: true }, { setting: true }, { flagId: "brave-recap" }]) {
    expect(testBinding({ ...spec, ...change })).not.toBe(testBinding(spec));
  }
});

test("check related Android store behavior without attributing extra results to the matching PR", () => {
  const row = labelPr({ title: '[Android] Relabel Chrome Web Store buttons as "Brave"',
    file_paths: ["browser/extensions/android/web_store_desktop_mode_tab_helper.cc"] });
  row.build_evidence = { ...row.build_evidence, release_platforms: ["Android"] };
  const plan = buildTestPlan([row]);
  expect(plan.map((item) => item.id)).toEqual([
    "android-extension-store-labels", "android-extension-logo", "android-extension-store-ua",
  ]);
  expect(plan.map((item) => Object.keys(item.merges))).toEqual([["70891"], [], []]);
  expect(buildTestPlan([{ ...row, title: "Revert Android extension change" }])).toEqual([]);
});
