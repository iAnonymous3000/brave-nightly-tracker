// @vitest-environment node
import { generatedBatch } from "../../tests/e2e/runtime-feed.js";
import { now } from "../../tests/e2e/feed.js";
import { PROBES, readRuntimeReport } from "./availability.js";
import { assertionBinding, caseBatches, caseIdentity, runtimeCases } from "./test-plan.js";
import { reviewViews, planImport } from "./review-queue.js";
import { sanitizeScheduledScanArtifact } from "./scheduled-scan.js";

function current() {
  const snapshot = generatedBatch();
  const raw = snapshot.runtime_report;
  raw.schema = 3;
  const current = runtimeCases(snapshot.prs);
  raw.retained = current.map(caseIdentity);
  raw.results.forEach((r, index) => { r.binding = assertionBinding(PROBES[index]); });
  raw.generated = current.map((spec) => ({ id: spec.id, flag_id: null, baseline: "present",
    enabled: null, positive: null, negative: null, binding: assertionBinding(spec) }));
  return snapshot;
}

function accept(feed) {
  const proof = feed.prs.find((row) => row.pr_number === 10).build_evidence;
  return readRuntimeReport(feed.runtime_report, proof, feed.batch_id, new Date(now), feed.prs);
}

test("retains the action, without reassigning historical merges to a later build", () => {
  const feed = current();
  const { retained } = feed.runtime_report;
  const active = runtimeCases(feed.prs, retained);
  const later = runtimeCases([], retained);
  expect(later.map(caseIdentity)).toEqual(active.map(caseIdentity));
  expect(later.every((spec) => !Object.keys(spec.merges).length)).toBe(true);
  expect(later.map((spec) => assertionBinding(spec))).toEqual(active.map((spec) => assertionBinding({ ...spec, merges: {} })));
  expect(accept(feed).checks).toHaveLength(9);
  const a = planImport(sanitizeScheduledScanArtifact(feed), { records: [], pending: [], warnings: [], scanHistory: [] });
  expect(reviewViews(a.records, a.coverage, new Date(now)).runtime.checks).toEqual(accept(feed).checks.map((check) =>
    check.id === "android-icon" ? { ...check, prNumbers: [] } : check));
});

test("runs every eligible action, including the newest change beyond two 48-case batches", () => {
  const original = generatedBatch().prs.find((r) => r.pr_number === 14);
  const rows = Array.from({ length: 101 }, (_, i) => ({ ...original, pr_number: 10001 + i }));
  const cases = runtimeCases(rows.reverse());
  const batches = caseBatches(cases);
  expect(batches.map((batch) => batch.length)).toEqual([48, 48, 5]);
  expect(batches.flat().at(-1).id).toBe("welcome-import-10101");
  expect(runtimeCases([], cases.map(caseIdentity)).length).toBe(101);
});

test.each([
  ["Settings label", 'Rename heading from "Open links" to "Open links here"', "settings-label", "app/brave_settings_strings.grdp"],
  ["Appearance", 'Add "Show the tabs" switch', "appearance-switch", "components/settings/brave_appearance_page/toggle.ts"],
  ["Get started", 'Add "Open here" toggle', "get-started-switch", "components/settings/getting_started_page/view.html"],
  ["Content", 'Add "Test content" toggle', "content-switch", "components/settings/brave_content_page/view.html"],
  ["Flag", "Add brave-local-options flag", "flag-entry", "browser/about_flags.cc"],
])("preserves reviewed %s template and literal only", (_, title, id, path) => {
  const original = generatedBatch().prs.find((r) => r.pr_number === 14);
  const [spec] = runtimeCases([{ ...original, title, body_excerpt: "", file_paths: [path] }]);
  expect(spec.action).toBe(id);
  const [restored] = runtimeCases([], [caseIdentity(spec)]);
  expect(restored).toEqual({ ...spec, merges: {} });
});

test.each([
  ["broader claim", (raw) => { raw.results[0].binding += " changed"; }],
  ["action mismatch", (raw) => { raw.generated[1].binding = raw.generated[0].binding; }],
  ["changed literal", (raw) => { raw.retained.at(-1).expected = "Unrelated wording"; }],
  ["unexpected action", (raw) => { raw.retained.push({ id: "arbitrary" }); }],
  ["duplicate", (raw) => { raw.retained.push(raw.retained[0]); }],
  ["source input", (raw) => { raw.retained[0].merges = { 7: "foreign" }; }],
  ["wrong schema", (raw) => { raw.schema = 2; }],
  ["missing plan", (raw) => { delete raw.retained; }],
])("withholds evidence on %s", (_, edit) => {
  const feed = current();
  edit(feed.runtime_report);
  expect(accept(feed)).toBeNull();
});

test("a registry cannot supply routes, selectors, or markup", () => {
  for (const entry of [
    { id: "android-icon", url: "https://example.com/" },
    { id: "flag-entry-24", expected: "brave-url#fragment" },
    { id: "settings-label-41", previous: "Old name", expected: "<unsafe>" },
    { id: "appearance-switch-14", expected: "hello\nthere" },
  ]) expect(() => runtimeCases([], [entry])).toThrow();
});

test("adding a recipe later cannot invent evidence or erase an older compatible report", () => {
  const feed = current();
  const raw = feed.runtime_report;
  raw.retained = raw.retained.filter((entry) => entry.id !== "android-icon-roundtrip");
  raw.generated = raw.generated.filter((result) => result.id !== "android-icon-roundtrip");
  const replay = accept(feed);
  expect(replay.checks.map((item) => item.id)).toContain("android-icon");
  expect(replay.checks.map((item) => item.id)).not.toContain("android-icon-roundtrip");
  raw.generated.pop();
  expect(accept(feed)).toBeNull();
});

test("a reviewed previous scope remains readable without upgrading the original receipt", () => {
  const feed = current();
  const spec = runtimeCases(feed.prs).find((item) => item.id === "android-icon");
  const result = feed.runtime_report.generated.find((item) => item.id === spec.id);
  const revision = () => accept(feed)?.checks.find((item) => item.id === spec.id)?.revision;
  expect(revision()).toBe("2");
  const old = { ...spec, description: "Settings opens the icon picker. Changing the launcher icon is untested." };
  result.binding = assertionBinding(old, "1");
  expect(revision()).toBe("1");
  result.binding = assertionBinding({ ...old, description: "The icon changed." }, "1");
  expect(accept(feed)).toBeNull();
  result.binding = assertionBinding({ ...old, merges: {} }, "1");
  expect(accept(feed)).toBeNull();
  result.binding = assertionBinding(old, "2");
  expect(accept(feed)).toBeNull();
});
