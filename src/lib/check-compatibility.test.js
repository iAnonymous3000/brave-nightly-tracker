// @vitest-environment node
import { checkCompatibility } from "../../scripts/check-compatibility.mjs";
import { batch, now, hour } from "../../tests/e2e/feed.js";
import { generatedBatch, runtimeBatch } from "../../tests/e2e/runtime-feed.js";
import { PROBES } from "./availability.js";
import { assertionBinding, caseIdentity, runtimeCases } from "./test-plan.js";
import { upstreamTargets } from "./upstream.js";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now + 90 * hour);
});
afterEach(() => vi.useRealTimers());

function withSourceReports() {
  const feed = generatedBatch();
  const { batch_id, version, tag_sha, browser_sha, run_id, attempt, checked_at } = feed.runtime_report;
  const receipt = { schema: 1, batch_id, version, tag_sha, browser_sha, run_id, attempt, checked_at };
  feed.portable_report = { ...receipt, results: [] };
  feed.upstream_report = {
    ...receipt,
    results: upstreamTargets(feed.prs).map(({ pr_number: pr, merge_commit_sha: merge }) => ({
      pr, merge, head: null, jobs: {}, paths: 0, compared: 0, matched: 0, added: 0, examples: [],
    })),
  };
  return feed;
}

test("replays a historical report at check time and imports the incoming feed over the saved queue", () => {
  const current = withSourceReports();
  const old = runtimeBatch();
  const original = structuredClone(current);
  expect(checkCompatibility(current, old)).toEqual({ rows: 12, checks: 8, verified: 8, upstream: 10, components: 0 });
  expect(current).toEqual(original);
});

test("accepts versioned assertions over the published legacy feed, then blocks a changed assertion", () => {
  const incoming = generatedBatch();
  const report = incoming.runtime_report;
  report.schema = 3;
  report.retained = runtimeCases(incoming.prs).map(caseIdentity);
  report.results.forEach((result, i) => { result.binding = assertionBinding(PROBES[i]); });
  report.generated = runtimeCases(incoming.prs).map((spec) => ({
    id: spec.id, binding: assertionBinding(spec), flag_id: null, enabled: null,
    baseline: "present", positive: null, negative: null,
  }));
  expect(checkCompatibility(incoming, generatedBatch()).checks).toBe(PROBES.length + report.generated.length);
  report.results[0].binding += "changed";
  expect(() => checkCompatibility(incoming)).toThrow(/Incoming queue.*runtime/);
});

test("fails closed when the previous report no longer matches the viewer's generated plan", () => {
  const old = generatedBatch();
  old.runtime_report.generated.pop();
  expect(() => checkCompatibility(generatedBatch(), old)).toThrow(/Published queue.*runtime/);
});

test.each(["runtime", "portable", "upstream"])("flags a %s report silently discarded at import", (name) => {
  const feed = withSourceReports();
  feed[name + "_report"].batch_id = "different";
  expect(() => checkCompatibility(feed)).toThrow(new RegExp("rejected " + name));
});

test("preserves PR collection on a browser outage without inheriting prior availability", () => {
  const current = withSourceReports();
  delete current.runtime_report;
  expect(checkCompatibility(current, generatedBatch())).toMatchObject({ rows: 12, checks: null, verified: 0 });
  expect(checkCompatibility(batch(), generatedBatch())).toMatchObject({ rows: 5, checks: null, verified: 0 });
});

test("rejects malformed queues and a future report even when replaying at the report timestamp", () => {
  const feed = generatedBatch();
  expect(() => checkCompatibility({ ...feed, checkpoint_safe: false })).toThrow(/safe checkpoint/);
  vi.setSystemTime(now - hour);
  expect(() => checkCompatibility(feed)).toThrow(/future check time/);
});
