// @vitest-environment node
import { now, hour } from "../../tests/e2e/feed.js";
import { runtimeBatch } from "../../tests/e2e/runtime-feed.js";
import { indexMethods, matchCandidates, loadReceipts, jobSummary, panelCheck, matchesWallet, selectSwift, permissionTimestamp } from "../../scripts/native/report.mjs";
import { createHash } from "node:crypto";
import { sourceURL, selectRun, verifyInput, codecDeclaration } from "../../scripts/native/prepare.mjs";
import { planImport, reviewViews } from "./review-queue.js";
import { googleTestRunners, readNativeEvidence } from "./native-evidence.js";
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
  expect(rows.get(10).observations[0].match).toBe("name");
  expect(rows.get(20).observations[0].match).toBe("file");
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
  (r) => { r.unavailable = [...googleTestRunners]; }, (r) => { r.unavailable = ["fake"]; },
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
    notRun: 8, withNamedResult: 5, withNameMatch: 3, sourceOnly: 2, sourceOnlyWithCandidates: 1, browser: 0, withAdditionalEvidence: 7, withoutCandidateButChecked: 2 }, unavailable: ["wallet"] });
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

test("only reviewed Swift methods transfer to an exact file and method in a later merge", () => {
  const path = "ios/TabManagerTests.swift", blob = "b".repeat(40);
  const spec = { basis: "upstream-methods", pr: 1, merge: "c".repeat(40), files: [{ path }], tests: ["Tabs.testMoved"] };
  const row = { pr: 51, merge, files: [{ filename: path, hasDiff: true, tagBlob: blob, mergeBlob: blob }] };
  const entry = { path, release_blob: blob, framework: "xctest",
    candidates: [{ name: "testMoved", matches: [{ pr: row.pr, merge_sha: merge }] }] };
  const upstream = { results: [row], native_plan: { files: [entry] } };
  expect(selectSwift(spec, upstream)).toEqual({ ...spec, pr: 51, merge });
  expect(selectSwift({ ...spec, basis: "adapted" }, upstream)).toBeUndefined();
  expect(selectSwift({ ...spec, tests: ["Tabs.testOther"] }, upstream)).toBeUndefined();
  expect(selectSwift({ ...spec, files: [{ path: "ios/Other.swift" }] }, upstream)).toBeUndefined();
  for (const change of [{ mergeBlob: "d".repeat(40) }, { tagBlob: "d".repeat(40) }, { hasDiff: false }]) {
    expect(selectSwift(spec, { ...upstream, results: [{ ...row, files: [{ ...row.files[0], ...change }] }] })).toBeUndefined();
  }
  entry.candidates[0].matches[0].pr++;
  expect(selectSwift(spec, upstream)).toBeUndefined();
});

test("Wallet timestamp probe requires a fractional clock and the right subject", () => {
  const path = "components/brave_wallet/common/value_conversion_utils.cc";
  const pr = { file_paths: [path], title: "Use whole milliseconds for wallet_getPermissions date" };
  const probe = { path, function: "PermissionRequestResponseToValue", inputMicros: 1700000000123750,
    outputMillis: 1700000000123, wholeMillis: true };
  expect(permissionTimestamp(pr, probe)).toContain("whole milliseconds");
  expect(permissionTimestamp({ ...pr, title: "Change network endpoint" }, probe)).toBeUndefined();
  for (const patch of [{ inputMicros: 1700000000123000 }, { outputMillis: 1700000000123.75 }, { wholeMillis: false }]) {
    expect(() => permissionTimestamp(pr, { ...probe, ...patch })).toThrow();
  }
});

test("an unrelated test pass remains distinguishable even with other PR evidence", () => {
  const { raw, ctx } = fixture();
  raw.rows[0].observations[0].match = "file";
  expect(readNativeEvidence(raw, ctx).rows[0]).toMatchObject({ named: 1, direct: 0, related: 1 });
  raw.rows[0].observations[0].match = "name";
  expect(readNativeEvidence(raw, ctx).rows[0]).toMatchObject({ named: 1, direct: 1, related: 0 });
  raw.rows[0].observations[0].match = "unsupported";
  expect(readNativeEvidence(raw, ctx)).toBeNull();
});

test("a reviewed hash is insufficient if the release plan identifies another test blob", () => {
  const data = Buffer.from("input with unicode…");
  const digest = createHash("sha256").update(data).digest("hex");
  const blob = createHash("sha1").update("blob " + data.length + "\0").update(data).digest("hex");
  const plan = { files: [{ path: file, release_blob: blob }] };
  expect(() => verifyInput(file, data, digest, plan)).not.toThrow();
  expect(() => verifyInput(file, data, "b".repeat(64), plan)).toThrow(/Review changed/);
  plan.files[0].release_blob = "b".repeat(40);
  expect(() => verifyInput(file, data, digest, plan)).toThrow(/Test bytes/);
});

test("the separate Wallet boundary observation requires a matching receipt and adds no passes", () => {
  const test = "ValueConversionUtilsUnitTest.ValueToNetworkInfoTest_ActiveRpcEndpointIndexOutOfRange";
  const probe = { path: "components/brave_wallet/common/value_conversion_utils.cc", function: "ValueToNetworkInfo",
    endpointCount: 7, requestedIndex: 7, parsedIndex: 7, inRange: false };
  const input = structuredClone(plan);
  input.files[0].release_blob = "a87989d7216370d023fe48d9ab941c39506dc720";
  input.files[0].candidates[0].name = test;
  const matches = new Map([["gtest:" + file + ":" + test, "passed"]]);
  const rows = selected();
  expect(matchCandidates(input, matches, rows, probe)[0].note).toContain("retained index 7");
  expect(rows.get(20).observations).toMatchObject([{ count: 1, match: "file" }]);
  expect(matchCandidates(input, matches, selected(), { ...probe, parsedIndex: 0 })[0].note).not.toContain("retained");
  expect(matchCandidates(input, new Map(), selected(), probe)[0].note).not.toContain("retained");
});

test("panel probes require both a matching scoped change and the release file", () => {
  const handler = "browser/ui/webui/brave_wallet/wallet_panel/wallet_panel_handler.cc";
  const api = "components/brave_wallet/browser/polkadot/polkadot_api_impl.cc";
  for (const [path, title, evidence] of [
    [handler, "Track panel occlusion", "initial occlusion"],
    [handler, "Get pending permission request through mojo", "selected matching accounts"],
    [handler, "Carry tip over the Polkadot bridge", "tip fields"],
    [api, "Reject non-null asset ids for Polkadot dapps", "non-null asset IDs"],
  ]) {
    const pr = { pr_number: 987654, title, file_paths: [path] };
    expect(panelCheck(pr)).toContain(evidence);
    expect(panelCheck({ ...pr, file_paths: [path === handler ? api : handler] })).toBeUndefined();
    expect(panelCheck({ ...pr, files_truncated: true })).toBeUndefined();
    expect(panelCheck({ ...pr, title: "Update the panel" })).toBeUndefined();
  }
  const hook = "components/brave_wallet_ui/common/hooks/use_sign_polkadot_tx_queue.tsx";
  expect(matchesWallet({ title: "Improve Polkadot request queue", file_paths: [hook] }, hook)).toBe(true);
  expect(matchesWallet({ title: "Improve Polkadot provider", file_paths: [hook] }, hook)).toBe(false);
});

test("only the exact reviewed auxiliary Base58 path can use the external dependency", () => {
  const release = { tag_sha: merge };
  expect(sourceURL("bitcoin/src/base58.cpp", release)).toBe(
    "https://raw.githubusercontent.com/bitcoin/bitcoin/8105bce5b384c72cf08b25b7c5343622754e7337/src/base58.cpp");
  expect(sourceURL("DEPS", release)).toBe("https://raw.githubusercontent.com/brave/brave-core/" + merge + "/DEPS");
  for (const other of ["bitcoin/src/base58.h", "bitcoin/src/../src/base58.cpp", "DEPS/other", "ios/Private.mm"]) {
    expect(() => sourceURL(other, release)).toThrow();
  }
});

test("the external codec declaration stays pinned across unrelated dependency edits", () => {
  const entry = '"third_party/bitcoin-core/src": "https://example.invalid/example@abc",';
  const data = codecDeclaration(Buffer.from("busy\n  " + entry + "\r\nother"));
  expect(data.toString()).toBe(entry + "\n");
  const digest = createHash("sha256").update(data).digest("hex");
  expect(() => verifyInput("DEPS", codecDeclaration(Buffer.from(entry + "\nroll")), digest)).not.toThrow();
  expect(() => verifyInput("DEPS", codecDeclaration(Buffer.from(entry + "x")), digest)).toThrow();
  expect(() => codecDeclaration(Buffer.from(entry + "\n" + entry))).toThrow();
  expect(() => codecDeclaration(Buffer.from("missing"))).toThrow();
});
