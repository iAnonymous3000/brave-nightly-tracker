// @vitest-environment node
import { now, hour } from "../../tests/e2e/feed.js";
import { runtimeBatch } from "../../tests/e2e/runtime-feed.js";
import { indexMethods, matchCandidates, loadReceipts, jobSummary, matchesWallet } from "../../scripts/native/report.mjs";
import { sourceURL, selectRun } from "../../scripts/native/prepare.mjs";
import { planImport, reviewViews } from "./review-queue.js";
import { readNativeEvidence } from "./native-evidence.js";
import { readyToShare } from "./sharing.js";

const merge = "a".repeat(40);
const file = "browser/feature_unittest.cc";
const name = "FeatureTest.Switch";
const passing = { status: "passed", results: [{ name, path: file, status: "passed" }] };
const methods = (report) => indexMethods([["gtest", report]]);
const plan = { tests: 1, files: [{ framework: "gtest", path: file, release_blob: "f".repeat(40),
  candidates: [{ name, matches: [{ pr: 10, merge_sha: merge, basis: "added" }, { pr: 20, merge_sha: merge, basis: "same-stem" }] }] }] };
const selected = () => new Map([10, 20].map((pr) => [pr, { pr, merge, observations: [], candidates: 0, skipped: 0, issues: [] }]));

test("one method shared by two PRs counts once and retains each match basis", () => {
  const rows = selected();
  expect(matchCandidates(plan, methods(passing), rows)).toHaveLength(1);
  expect(rows.get(10).observations[0].detail).toContain("name in the PR");
  expect(rows.get(20).observations[0].detail).toContain("Related file only");
  rows.get(10).merge = "b".repeat(40);
  expect(() => matchCandidates(plan, methods(passing), rows)).toThrow(/Wrong PR merge/);
});

test.each([{ status: "skipped" }, { name: "Other.Switch" }, { path: "other_unittest.cc" }])(
  "a skipped method or partial identifier never counts as exercised %j", (patch) => {
    const rows = selected();
    const result = methods({ ...passing, results: [{ ...passing.results[0], ...patch }] });
    const [item] = matchCandidates(plan, result, rows);
    expect(item.status).not.toBe("passed");
    expect(rows.get(10)).toMatchObject({ candidates: 1, observations: [] });
  });

test("rejects both duplicated and incomplete reports", () => {
  expect(() => methods({ ...passing, results: [...passing.results, ...passing.results] })).toThrow();
  expect(() => methods({ ...passing, status: "failed" })).toThrow();
  expect(() => matchCandidates({ ...plan, tests: 2 }, new Map(), selected())).toThrow();
});

test("input resolution is confined to the pinned source hosts", () => {
  const release = { tag_sha: merge, chromium_version: "160.0.8195.60" };
  expect(sourceURL(file, release)).toBe("https://raw.githubusercontent.com/brave/brave-core/" + merge + "/" + file);
  expect(sourceURL("chromium/components/x.cc", release)).toBe("https://raw.githubusercontent.com/chromium/chromium/160.0.8195.60/components/x.cc");
  for (const bad of ["browser/../outside", "browser/%2e%2e/test", "https://example.org", "browser//lib.h"]) {
    expect(() => sourceURL(bad, release)).toThrow();
  }
  expect(() => sourceURL("chromium/x.cc", { ...release, chromium_version: "161" })).toThrow();
});

function fixture() {
  const feed = runtimeBatch();
  const state = planImport(feed, { records: [], scanHistory: [], warnings: [], pending: [] });
  const views = reviewViews(state.records, state.coverage, new Date(now));
  const { proof, runtime } = views;
  const ctx = { proof, batchId: feed.batch_id, runtime, records: views.all };
  const raw = {
    schema: 1, tag: runtime.tag, browser: runtime.browser, version: runtime.version, scan: runtime.runUrl,
    batchId: ctx.batchId, run: "1001", attempt: "2", at: new Date(now).toISOString(),
    unavailable: [], rows: [{ pr: 10, merge, candidates: 1, skipped: 0, issues: [], observations: [{ kind: "gtest", count: 1, detail: "Synthetic dependency." }] }],
  };
  return { raw, ctx, views };
}
beforeEach(() => vi.useFakeTimers().setSystemTime(now));
afterEach(() => vi.useRealTimers());

test("the validated receipt links the exact attempt without elevating the PR or creating a draft", () => {
  const { raw, ctx, views } = fixture();
  const before = readyToShare(views);
  expect(readNativeEvidence(raw, ctx)?.runUrl).toMatch(/runs\/1001\/attempts\/2$/);
  expect(readyToShare(views)).toEqual(before);
  expect(views.all.find((pr) => pr.pr_number === 10).availability.status).toBe("untested");
  expect(readNativeEvidence(raw, ctx, new Date(now + 36 * hour))).toBeNull();
});

test.each([
  (r) => { r.rows[0].skipped = 1; }, (r) => { r.rows[0].issues = ["wrong"]; },
  (r) => { r.unavailable = ["ads", "core"]; }, (r) => { r.unavailable = ["fake"]; },
  (r) => { r.unavailable = ["swift", "swift"]; }, (r) => { delete r.unavailable; },
  (r) => { r.scan += "0"; }, (r) => { r.version = "v1.104.20"; }, (r) => { r.rows = []; },
  (r) => { r.rows[0].merge = "c".repeat(40); }, (r) => { r.rows[0].candidates = 0; },
  (r) => { r.rows[0].observations[0].kind = "browser-pass"; }, (r) => { r.run = "2/attempts/3"; },
  (r) => { r.at = new Date(now + 1).toISOString(); }, (r) => { r.at = new Date(now - hour).toISOString(); },
  (r) => { r.rows[0].observations[0].count = -3; }, (r) => { r.batchId += "-replaced"; },
])("rejects stale, misattributed or malformed supplementary results %#", (change) => {
  const { raw, ctx } = fixture();
  change(raw);
  expect(readNativeEvidence(raw, ctx)).toBeNull();
});

test("a failed runner cannot contribute stale receipts or hide healthy ones", async () => {
  const { raw, ctx } = fixture();
  const read = vi.fn(async (file) => file);
  const { receipts, unavailable } = await loadReceipts({ JVM_STATUS: "failure", SWIFT_STATUS: "skipped" }, read);
  expect(read).not.toHaveBeenCalledWith("results/jvm");
  expect(read).not.toHaveBeenCalledWith("results/swift");
  expect(receipts.core).toBe("results/core");
  expect(unavailable).toEqual(["jvm", "swift"]);
  expect(readNativeEvidence({ ...raw, unavailable }, ctx)?.unavailable).toEqual(["Android JUnit", "Swift"]);
  await expect(loadReceipts({ ADS_STATUS: "unknown" }, read)).rejects.toThrow();
  await expect(loadReceipts({ GITHUB_ACTIONS: "true" }, read)).rejects.toThrow();
});

test("run summary separates candidate outcomes from PR counts and identifies missing runners", () => {
  const text = jobSummary({ totals: { reviewed: 9, candidatePRs: 6, candidates: 20, matched: 11, skipped: 1,
    notRun: 8, withNamedResult: 5, withAdditionalEvidence: 7, withoutCandidateButChecked: 2 }, unavailable: ["wallet"] });
  expect(text).toContain("| 11 | 1 | 8 | 20 |");
  expect(text).toContain("2 of 3 PRs without");
  expect(text).toContain("2 PRs have no additional");
  expect(text).toContain("Wallet");
});

test("a workflow trigger can use only the exact published parent run and attempt", () => {
  const runtime = { run_id: "72", attempt: "3" };
  const env = { GITHUB_EVENT_NAME: "workflow_run", PARENT_RUN: "72", PARENT_ATTEMPT: "3" };
  expect(selectRun(runtime, env)).toBe("72");
  expect(selectRun(runtime, { GITHUB_EVENT_NAME: "workflow_dispatch" })).toBe("72");
  for (const patch of [{ PARENT_RUN: "73" }, { PARENT_ATTEMPT: "2" }, { PARENT_ATTEMPT: undefined }]) {
    expect(() => selectRun(runtime, { ...env, ...patch })).toThrow();
  }
});

test("touching a Wallet dependency alone cannot establish a second behavior", () => {
  const hide = "components/hide_card_popup.tsx", freeze = "components/freeze_unfreeze_card_popup.tsx";
  const pr = { title: "[Wallet] Use dark theme buttons in Hide Card popup", file_paths: [hide, freeze] };
  expect(matchesWallet(pr, hide)).toBe(true);
  expect(matchesWallet(pr, freeze)).toBe(false);
  expect(matchesWallet({ ...pr, file_paths: [freeze] }, hide)).toBe(false);
  expect(matchesWallet({ ...pr, title: "[Wallet] Freeze Unfreeze Card Popup" }, freeze)).toBe(true);
});
