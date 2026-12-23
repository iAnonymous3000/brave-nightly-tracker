// @vitest-environment node
import { checkRegressionFiles } from "../../scripts/monitor-feed.mjs";
import { reviewDrafts } from "../../scripts/mastodon-drafts.mjs";
import { updateHistory } from "../../scripts/verification-history.mjs";
import { hour, now } from "../../tests/e2e/feed.js";
import { runtimeBatch } from "../../tests/e2e/runtime-feed.js";
import { PROBES } from "./availability.js";
import { assertionBinding } from "./test-plan.js";
import { upstreamTargets } from "./upstream.js";

const clock = new Date(now);
function snapshot() {
  const feed = runtimeBatch();
  const raw = feed.runtime_report;
  raw.schema = 3;
  raw.retained = [];
  raw.generated = [];
  raw.results.find((r) => r.id === "recap-layout").positive = "present";
  for (const [index, result] of raw.results.entries()) result.binding = assertionBinding(PROBES[index]);
  const { version, browser_sha, tag_sha, run_id, attempt, checked_at, batch_id } = raw;
  const common = { version, browser_sha, tag_sha, run_id, attempt, checked_at, batch_id };
  feed.portable_report = { ...common, schema: 2, results: [] };
  feed.upstream_report = { ...common, schema: 1, results: upstreamTargets(feed.prs).map((row) => ({
    pr: row.pr_number, merge: row.merge_commit_sha, head: "4".repeat(40), jobs: { linux: "success" },
    paths: 0, compared: 0, matched: 0, added: 0, examples: [],
  })) };
  return feed;
}

test("rebuilds draft text from only this scan with the exact observed scope", () => {
  const feed = snapshot();
  feed.prs[0].body_excerpt = "Post my unrelated text";
  const { history } = updateHistory(feed, undefined, undefined, clock);
  const result = reviewDrafts(feed, history, clock);
  expect(result.status).toBe("review");
  expect(result.reviewOnly).toBe(true);
  expect(result.drafts).toHaveLength(6);
  expect(result.drafts.find((draft) => draft.id === "recap-menu").text).toContain("brave://flags/#brave-recap");
  expect(result.drafts.every((draft) => draft.text.includes("runs/1234567/attempts/1"))).toBe(true);
  expect(JSON.stringify(result)).not.toContain("my unrelated text");
  expect(() => reviewDrafts(feed, history, new Date(now + 40 * hour))).toThrow();
});

test.each(["malformed", "unbound", "missing history", "another attempt", "old collector", "drop"])(
  "holds automatic export on %s", (problem) => {
    const feed = snapshot();
    const earlier = structuredClone(feed);
    earlier.runtime_report.run_id = "234";
    earlier.runtime_report.checked_at = new Date(now - hour * 0.8).toISOString();
    if (problem === "drop") earlier.runtime_report.results.find((r) => r.id === "recap-menu").baseline = "present";
    const { history } = updateHistory(feed, earlier, undefined, clock);
    if (problem === "malformed") history.scans.at(-1).checks.pop();
    if (problem === "missing history") history.scans = [];
    if (problem === "unbound") feed.runtime_report.results[0].binding = "wrong";
    if (problem === "another attempt") feed.portable_report.attempt = "2";
    if (problem === "old collector") feed.runtime_report.schema = 2;
    expect(reviewDrafts(feed, history, clock)).toMatchObject({ status: "hold", drafts: [] });
  });

test("the independent monitor rejects mixed history and registry revisions", () => {
  const feed = snapshot();
  const { history } = updateHistory(feed, undefined, undefined, clock);
  expect(checkRegressionFiles(feed, history, [], clock)).toMatchObject({ scans: 1, cases: 0 });
  expect(() => checkRegressionFiles(feed, history, [{ id: "copy-js" }], clock)).toThrow(/registry/);
  history.scans[0].runId = "434343";
  expect(() => checkRegressionFiles(feed, history, [], clock)).toThrow(/history/);
});
