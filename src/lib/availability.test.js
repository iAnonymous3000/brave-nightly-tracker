import { runtimeBatch } from "../../tests/e2e/runtime-feed.js";
import { now, hour } from "../../tests/e2e/feed.js";
import { availabilityFor, readRuntimeReport } from "./availability.js";
import { editorialFor } from "./editorial.js";
import { alreadyApplied, planImport, planScan, reviewViews } from "./review-queue.js";
import { sanitizeScheduledScanArtifact } from "./scheduled-scan.js";
import { buildLeoReviewPrompt } from "./tracker-core.js";

const empty = () => ({ records: [], pending: [], scanHistory: [], revision: 0, warnings: [] });
const row = (rows, number) => rows.find((pr) => pr.pr_number === number);
function read(feed, at = now) {
  return readRuntimeReport(feed.runtime_report, row(feed.prs, 10).build_evidence, feed.batch_id, new Date(at));
}
const check = (report, id) => report.checks.find((result) => result.id === id);
const view = (plan, at = now) => reviewViews(plan.records, plan.coverage, new Date(at));

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => vi.useRealTimers());

test("every claim comes from the expected observation and has an attempt-specific receipt", () => {
  const feed = runtimeBatch();
  const report = read(feed);
  expect(report.runUrl).toBe("https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/1234567/attempts/1");
  expect(check(report, "shields").status).toBe("default");
  expect(check(report, "pinned-tabs")).toMatchObject({ status: "setting", enabled: false });
  expect(check(report, "recap-menu")).toMatchObject({ status: "flag", flagId: "brave-recap" });
  expect(check(report, "recap-layout").status).toBe("inconclusive");
  const setting = feed.runtime_report.results.find((result) => result.id === "pinned-tabs");
  setting.enabled = true;
  expect(check(read(feed), "pinned-tabs").status).toBe("default");
  setting.enabled = null;
  expect(check(read(feed), "pinned-tabs").status).toBe("inconclusive");
});

test.each([
  { version: "v1.104.15" }, { tag_sha: "d".repeat(40) }, { browser_sha: "e".repeat(40) },
  { batch_id: "other" }, { schema: 2 }, { run_id: "1/.." }, { attempt: "1#foo" }, { attempt: 1 },
  { platform: "Windows" }, { arch: "arm64" }, { profile: "custom" },
  { sha256: "0".repeat(64) }, { sha256: "z".repeat(64) }, { checked_at: "invalid" },
  { checked_at: new Date(now - 2 * hour).toISOString() }, { checked_at: new Date(now + 1).toISOString() },
  { results: [] },
])("rejects incomplete or wrongly attributed reports %j", (patch) => {
  const feed = runtimeBatch();
  Object.assign(feed.runtime_report, patch);
  expect(read(feed)).toBeNull();
});

test("a missing or duplicate probe, unknown observation or wrong flag invalidates the report", () => {
  const feed = runtimeBatch();
  const rows = feed.runtime_report.results;
  const first = rows[0];
  for (const patch of [{ id: rows[1].id }, { baseline: "ok" }, { flag_id: "other" }, { enabled: true }, { positive: "present" }]) {
    rows[0] = { ...first, ...patch };
    expect(read(feed)).toBeNull();
  }
});

test.each([
  ["absent", "absent", "absent"], ["absent", "present", "present"],
  ["inconclusive", "present", "absent"], ["present", "inconclusive", "absent"],
  ["absent", "present", "inconclusive"],
])("a failed baseline or control cannot establish a flag requirement (%s, %s, %s)", (baseline, positive, negative) => {
  const feed = runtimeBatch();
  Object.assign(feed.runtime_report.results.find((item) => item.id === "recap-menu"), { baseline, positive, negative });
  expect(check(read(feed), "recap-menu").status).toBe("inconclusive");
});

test("a saved result survives import, reaches review prompts, and expires while the queue remains usable", () => {
  const feed = runtimeBatch();
  const saved = planImport(sanitizeScheduledScanArtifact(feed), empty());
  const active = view(saved);
  expect(active.counts).toEqual({ code: 1, untested: 1, verified: 6, limited: 1 });
  const pr = row(active.all, 42698);
  expect(buildLeoReviewPrompt([pr])).toContain(active.runtime.runUrl);
  expect(pr.availability.status).toBe("flag");
  expect(row(active.all, 12).availability).toBeNull();
  const expiry = Date.parse(feed.runtime_report.checked_at) + 36 * hour;
  expect(view(saved, expiry).runtime).toBeTruthy();
  const stale = view(saved, expiry + 1);
  expect(stale.runtime).toBeNull();
  expect(row(stale.all, 42698).availability.status).toBe("untested");
  expect(row(stale.all, 11).availability.status).toBe("code");
  expect(buildLeoReviewPrompt(stale.all)).not.toContain(active.runtime.runUrl);
});

test("restore, replace and withdraw evidence on a repaired batch without duplicating the queue", () => {
  const feed = runtimeBatch();
  const without = { ...feed, runtime_report: undefined };
  const first = planImport(without, empty());
  expect(alreadyApplied(feed, first)).toBe(false);
  const withTests = planImport(feed, first);
  expect(alreadyApplied(feed, withTests)).toBe(true);
  const retry = structuredClone(feed);
  retry.runtime_report.attempt = "2";
  expect(alreadyApplied(retry, withTests)).toBe(false);
  expect(view(planImport(retry, withTests)).runtime.runUrl).toMatch(/attempts\/2$/);
  expect(alreadyApplied(without, withTests)).toBe(false);
  const corrected = planImport(without, withTests);
  expect(corrected.records.length).toBe(feed.row_count);
  expect(view(corrected).runtime).toBeNull();
  const updated = row(feed.prs, 42698);
  updated.build_evidence = { ...updated.build_evidence, status: "after" };
  expect(alreadyApplied(feed, withTests)).toBe(false);
  expect(row(view(planImport(feed, withTests)).all, 42698).availability).toBeNull();
});

test("a manual scan cannot transfer an old claim to a different merge or browser with the same tag", () => {
  const first = planImport(runtimeBatch(), empty());
  const changes = structuredClone(first.records);
  const other = row(changes, 42698);
  other.build_evidence.merge_sha = other.merge_commit_sha = "1".repeat(40);
  row(changes, 42557).build_evidence.browser_sha = "9".repeat(40);
  const manual = planScan({
    checkpointSafe: true, mergedRecords: changes, nextHistory: [], scanAt: new Date(now).toISOString(),
  }, first, first.coverage.from, false);
  const next = view(manual);
  expect(row(next.all, 42698).availability.status).toBe("untested");
  expect(check(next.runtime, "recap-menu").prNumbers).toEqual([]);
  expect(row(next.source, 42557)).toBeUndefined();
  expect(row(next.all, 42557).availability).toBeNull();
  for (const pr of changes) if (pr.build_evidence) pr.build_evidence.status = "after";
  expect(view(manual).runtime).toBeNull();
});

test("a reported revert suppresses the link, the row verdict and unsupported prompt claims", () => {
  const queue = planImport(runtimeBatch(), empty());
  const revert = row(queue.records, 14);
  revert.title = "Revert shared pinned tabs";
  revert.body_excerpt = "Reverts #42842";
  const results = view(queue);
  const original = row(results.all, 42842);
  expect(original.availability).toBeNull();
  expect(row(results.source, 42842)).toBeUndefined();
  expect(check(results.runtime, "pinned-tabs").prNumbers).toEqual([42889]);
  expect(buildLeoReviewPrompt([original])).toContain('"revert_reported": true');
});

test("only explicit source evidence can support a code-only assessment", () => {
  const base = row(runtimeBatch().prs, 10);
  const status = (changes) => availabilityFor({ ...base, ...changes }, null)?.status;
  expect(status({ title: "Add internal support for a new feature" })).toBe("untested");
  expect(status({ body_excerpt: "No behavior changes. Cleanup." })).toBe("code");
  expect(status({ body_excerpt: "No behavior changes to preferences. Adds a new option." })).toBe("untested");
  expect(status({ labels: ["pr/tests-only", "release-notes/include"] })).toBe("untested");
  const sha = "89f07d1248587d667b59cfd7252f0efe48a1c923";
  const controller = {
    ...base, pr_number: 42466, title: "Add PeekControllerImpl to host a Peek in the active tab",
    merge_commit_sha: sha, build_evidence: { ...base.build_evidence, merge_sha: sha },
  };
  expect(status(controller)).toBe("code");
  expect(editorialFor(controller).type).toBe("maintenance");
  expect(status({ pr_number: 42466 })).toBe("untested");
});
