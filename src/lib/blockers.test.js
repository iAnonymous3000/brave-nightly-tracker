import { batch, now } from "../../tests/e2e/feed.js";
import { runtimeBatch } from "../../tests/e2e/runtime-feed.js";
import { availabilityFor, availabilityGroup, classifyObservation, readRuntimeReport } from "./availability.js";
import { blockerLabels, verificationBlocker } from "./blockers.js";
import desktop from "./blockers-desktop.js";
import internals from "./blockers-internals.js";
import mobile from "./blockers-mobile.js";
import services from "./blockers-services.js";
import { sourceOnlyReason } from "./source-scope.js";
import { validSamples, dataPaths, sourceSample, releaseDataDescription, sourceStatus } from "./release-checks.js";
import { reviewViews } from "./review-queue.js";
import { readUpstreamReport } from "./upstream.js";
import { upstreamHealth } from "../../scripts/monitor-feed.mjs";

const reviewed = [...desktop, ...internals, ...mobile, ...services];
const oid = "e".repeat(40);

test("each historical assessment is unique, non-executable and bound to one merge", () => {
  expect(new Set(reviewed.map(([id]) => id)).size).toBe(reviewed.length);
  for (const [pr_number, merge_commit_sha, kind, reason, next] of reviewed) {
    const row = { pr_number, merge_commit_sha };
    expect(merge_commit_sha).toMatch(/^[0-9a-f]{40}$/);
    expect(Object.hasOwn(blockerLabels, kind)).toBe(true);
    expect(reason.length).toBeGreaterThan(20);
    expect(next.length).toBeGreaterThan(20);
    expect(verificationBlocker(row)).toMatchObject({ reviewed: true, kind, next, reason });
    expect(verificationBlocker({ ...row, merge_commit_sha: oid }).reviewed).toBe(false);
    expect(verificationBlocker({ ...row, build_evidence: { merge_sha: oid } }).reviewed).toBe(false);
    expect(sourceOnlyReason(row)).toBeNull();
  }
});

test.each([
  ["[iOS] New tab menu", [], "device"],
  ["Log in to an account", [], "account"],
  ["Android toolbar", ["android/ui/BarTest.java"], "native"],
  ["Fix UI", ["browser/view_browsertest.cc"], "native"],
  ["New tab menu", [], "interaction"],
  ["Schema migration", [], "data"],
  ["VPN error", [], "service"],
  ["Upgrade from Chromium 1", [], "build"],
  ["visit https://example.invalid/ now", [], "review"],
])("new merge gets a bounded suggestion for %s", (title, file_paths, kind) => {
  const hint = verificationBlocker({ title, file_paths });
  expect(hint).toMatchObject({ kind, reviewed: false });
  expect(JSON.stringify(hint)).not.toContain("example.invalid");
});

test("clipboard non-effect, fixture setup and missing observation give separate outcomes", () => {
  expect(classifyObservation({ id: "copy-js" }, { baseline: "absent" })).toBe("unobserved");
  expect(classifyObservation({ id: "copy-js" }, { baseline: "inconclusive" })).toBe("inconclusive");
  expect(classifyObservation({ fixture: "news-settings" }, { baseline: "present" })).toBe("setup");
  expect(availabilityGroup({ status: "unobserved", runUrl: "test" })).toBe("limited");
});

test("a version comparison requires the released build, target and both manifests", () => {
  const feed = runtimeBatch();
  const pr = feed.prs.find((r) => r.pr_number === 10);
  const read = () => readRuntimeReport(feed.runtime_report, pr.build_evidence, feed.batch_id, new Date(now));
  feed.runtime_report.chromium_version = "160.0.8195.60";
  pr.title = "Upgrade from Chromium 160.0.8195.35 to Chromium 160.0.8195.60";
  pr.file_paths = ["package.json", "patches/DEPS.patch"];
  const result = availabilityFor(pr, read());
  expect(result.status).toBe("version");
  expect(result.description).toContain("matches");
  expect(availabilityGroup(result)).toBe("limited");
  feed.runtime_report.chromium_version = "160.0.8195.70";
  expect(availabilityFor(pr, read()).description).toContain("differs");
  pr.file_paths.pop();
  expect(availabilityFor(pr, read()).status).toBe("untested");
  feed.runtime_report.chromium_version = "160.0.8195.70-dev";
  expect(read()).toBeNull();
});

const resource = "android/app/translations/test_ja.xtb";
const db = "components/brave_ads/core/test/data/database/migration/database_schema_64.sqlite";
test("only sample changed paths with safe names and bounded file types", () => {
  const pr = { file_paths: ["../x", "/tmp/file", "app/../header.h", "file?arg", "bar_test.cc", "app/a.cc", "data.md"] };
  expect(sourceSample(pr)).toEqual(["app/a.cc", "data.md"]);
  expect(dataPaths({ file_paths: [db, "x/" + db, db.replace("64", "67")] })).toEqual([db]);
  expect(sourceStatus(oid, null)).toBe("unknown");
  expect(sourceStatus(oid, "d".repeat(40))).toBe("edited");
  expect(releaseDataDescription([{ path: db, status: "passed" }])).toContain("migration itself did not run");
});

test("release samples require identical blobs and a complete valid receipt before getting limited credit", () => {
  const feed = batch();
  const pr = feed.prs.find((r) => r.pr_number === 10);
  pr.file_paths = [resource];
  const row = { path: resource, status: "same", mergeBlob: oid, tagBlob: oid };
  const data = { path: resource, status: "passed", entries: 123 };
  const item = { pr: 10, merge: pr.merge_commit_sha, head: oid, jobs: { linux: "success" },
    paths: 0, compared: 0, matched: 0, added: 0, examples: [], sources: [row], dataChecks: [data] };
  const report = { ...pr.build_evidence, batch_id: feed.batch_id, schema: 2, results: [item], run_id: "543", attempt: "1" };
  const runtime = { schema: 2, run_id: report.run_id, attempt: report.attempt, checked_at: report.checked_at };
  const portable = { ...report, results: [], schema: 1 };
  const views = () => reviewViews(feed.prs, { from: feed.merged_since, batchId: feed.batch_id, runtime, upstream: report, portable }, new Date(now));
  const health = () => upstreamHealth({ ...feed, runtime_report: runtime, upstream_report: report, portable_report: portable }, new Date(now));
  expect(validSamples(pr, item)).toBe(true);
  expect(views().counts).toMatchObject({ verified: 0, limited: 1, untested: 0 });
  expect(health().status).toBe("passed");
  for (const bad of [{ path: "BAD" }, { entries: 0 }, { entries: 999999 }, { status: "failed" }]) {
    expect(validSamples(pr, { ...item, dataChecks: [{ ...data, ...bad }] })).toBe(false);
  }
  for (const bad of [{ tagBlob: null }, { path: "BAD" }, { status: "edited", tagBlob: "f".repeat(40) }]) {
    expect(validSamples(pr, { ...item, sources: [{ ...row, ...bad }] })).toBe(false);
  }
  expect(readUpstreamReport({ ...report, schema: 1 }, feed, new Date(now))).toBeNull();
  item.dataChecks = [{ ...data, status: "unavailable", entries: null }];
  expect(views().counts.untested).toBe(1);
  expect(health().status).toBe("incomplete");
  item.sources = [];
  expect(readUpstreamReport(report, feed, new Date(now))).toBeNull();
});
