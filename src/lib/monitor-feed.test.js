// @vitest-environment node
import { checkFeed, comparePublicMerges, readPublicFeed, runMonitor } from "../../scripts/monitor-feed.mjs";
import { updateHistory } from "../../scripts/verification-history.mjs";
import { assertionBinding, runtimeCases } from "./test-plan.js";
import { upstreamTargets } from "./upstream.js";
import { PROBES } from "./availability.js";
import { loadMockScanResults } from "./mock-data.js";
import { buildNextScheduledScanState, buildQueueSnapshot, buildScheduledScanArtifact } from "./scheduled-scan.js";

const scanAt = "2026-03-29T16:00:00.000Z";
const now = new Date("2026-03-30T06:17:00.000Z");

async function feed(count = 1, proof = null) {
  const [sample] = await loadMockScanResults();
  const records = Array.from({ length: count }, (_, index) => ({
    ...sample, pr_number: index + 1,
    url: "https://github.com/brave/brave-core/pull/" + (index + 1),
    api_url: "https://api.github.com/repos/brave/brave-core/pulls/" + (index + 1),
    ...(proof && !index ? { merge_commit_sha: proof.merge_sha, build_evidence: proof } : {}),
  }));
  const args = {
    scanAt, mergedSince: "2026-03-23T16:00:00.000Z",
    result: {
      checkpointSafe: true, mergedRecords: records, incomingCount: count,
      nextHistory: [{
        id: scanAt, scanned_at: scanAt, total_results: count,
        new_pr_numbers: records.map((row) => row.pr_number), updated_pr_numbers: [],
      }],
    },
  };
  const state = buildNextScheduledScanState(args);
  return { state, delta: buildScheduledScanArtifact(args), snapshot: buildQueueSnapshot(state, { now }) };
}

test("checks public raw Contents requests without credentials, including large checkpoint files", async () => {
  const { state, delta, snapshot } = await feed();
  const files = {
    "scheduled-scan-state": state, "latest-scheduled-scan": delta, "queue-snapshot": snapshot,
  };
  const fetchImpl = vi.fn(async (url, options) => {
    expect(options.headers.Accept).toBe("application/vnd.github.raw+json");
    expect(options.headers.Authorization).toBeUndefined();
    expect(url).toMatch(/^https:\/\/api\.github\.com\/repos\/iAnonymous3000\/brave-nightly-tracker\/contents\/data\/[\w-]+\.json\?ref=scan-data$/);
    const file = new URL(url).pathname.split("/").at(-1).replace(".json", "");
    const padding = file === "scheduled-scan-state" ? " ".repeat(1_048_576) : "";
    return new Response(JSON.stringify(files[file]) + padding);
  });
  const result = checkFeed(await readPublicFeed(fetchImpl), now);
  expect(fetchImpl).toHaveBeenCalledTimes(3);
  expect(result).toMatchObject({ checkpoint: scanAt, queue: 1, eligible: 1, verified: 0 });
});

test("HTTP failure cannot look like a valid unauthenticated queue", async () => {
  const denied = async () => Response.json({ message: "Not Found" }, { status: 404 });
  await expect(readPublicFeed(denied)).rejects.toThrow(/Not Found/);
});

test("checks both freshness boundaries and rejects an empty rolling window", async () => {
  const current = await feed();
  expect(() => checkFeed(current, new Date("2026-03-31T06:17:00Z"))).toThrow(/older than 36 hours/);
  current.snapshot.generated_at = current.snapshot.latest_scan.scan_at = "2026-03-27T16:00:00.000Z";
  expect(() => checkFeed(current, now)).toThrow(/Public queue.*older than 36 hours/);
  const empty = await feed(0);
  expect(() => checkFeed(empty, now)).toThrow(/empty/);
});

test.each([
  ["checkpoint", (f) => { f.delta.checkpoint_safe = false; }, /safe checkpoint/],
  ["mixed dates", (f) => { f.delta.merged_since = "2026-03-22T00:00:00Z"; }, /does not match/],
  ["damaged state", (f) => { f.state.records = []; }, /state/i],
  ["delta in place of snapshot", (f) => { f.snapshot = f.delta; }, /differs/],
  ["changed PR", (f) => { f.snapshot.prs[0].title = "Other change"; }, /differs/],
  ["misreported scan count", (f) => { f.snapshot.source_run.incoming_count++; }, /differs/],
])("rejects unhealthy data for %s", async (_label, damage, problem) => {
  const current = await feed();
  damage(current);
  expect(() => checkFeed(current, now)).toThrow(problem);
});

test("allows young PRs and sparse data but detects a sustained loss of build ancestry", async () => {
  const noEvidence = await feed(5);
  expect(() => checkFeed(noEvidence, now)).toThrow(/No recent build/);
  for (const row of noEvidence.state.records) {
    row.merged_at = "2026-03-29";
    row.merged_at_full = row.updated_at = "2026-03-29T07:08:00.000Z";
  }
  noEvidence.snapshot = buildQueueSnapshot(noEvidence.state, { now });
  expect(checkFeed(noEvidence, now).eligible).toBe(0);
  const proof = {
    version: "v1.104.16", status: "included", tag_sha: "a".repeat(40), browser_sha: "b".repeat(40),
    merge_sha: "c".repeat(40), release_url: "https://github.com/brave/brave-browser/releases/tag/v1.104.16",
    published_at: "2026-03-25T16:00:00.000Z", checked_at: scanAt,
  };
  expect(checkFeed(await feed(5, proof), now)).toMatchObject({ eligible: 5, verified: 1 });
  const stale = await feed(5, { ...proof, checked_at: "2026-03-26T16:00:00.000Z" });
  expect(() => checkFeed(stale, now)).toThrow(/No recent build/);
});

test("detects an upstream gap and recovers once the same public merge is in the feed", async () => {
  const { snapshot } = await feed(2);
  const rows = snapshot.prs.map((row) => ({
    number: row.pr_number, title: row.title, html_url: row.url,
    pull_request: { merged_at: row.merged_at_full, url: row.api_url },
    updated_at: row.updated_at, labels: [],
  }));
  const result = { total_count: 2, incomplete_results: false, items: rows };
  const search = vi.fn(async (url, options) => {
    expect(new URL(url).searchParams.get("q")).toBe(
      "repo:brave/brave-core is:pr is:merged merged:2026-03-23T16:00:00.000Z..2026-03-29T10:00:00.000Z"
    );
    expect(options.headers.Authorization).toBeUndefined();
    return Response.json(result);
  });
  const missing = { ...snapshot, prs: snapshot.prs.slice(0, 1) };
  await expect(comparePublicMerges(missing, search)).rejects.toThrow(/Missing or mismatched: #2/);
  await expect(comparePublicMerges(snapshot, search)).resolves.toEqual({ upstream: 2, sampled: 2 });
  result.incomplete_results = true;
  await expect(comparePublicMerges(snapshot, search)).rejects.toThrow(/incomplete/);
  result.incomplete_results = false;
  result.total_count = 3;
  await expect(comparePublicMerges(snapshot, search)).rejects.toThrow(/incomplete/);
});

function mockPublicFeed({ state, delta, snapshot }, reports = {}) {
  const files = {
    ...reports,
    "scheduled-scan-state": state, "latest-scheduled-scan": delta, "queue-snapshot": snapshot,
  };
  return async (url) => {
    const file = new URL(url).pathname.split("/").at(-1).replace(".json", "");
    if (file === "issues") {
      const items = snapshot.prs.map((row) => ({
        number: row.pr_number, title: row.title, html_url: row.url, labels: [],
        pull_request: { merged_at: row.merged_at_full }, updated_at: row.updated_at,
      }));
      return Response.json({ total_count: items.length, incomplete_results: false, items });
    }
    return files[file] ? Response.json(files[file]) : Response.json({ message: "Unavailable" }, { status: 404 });
  };
}

async function runtimeFeed() {
  const proof = {
    version: "v1.104.16", status: "included", tag_sha: "a".repeat(40), browser_sha: "b".repeat(40),
    merge_sha: "c".repeat(40), release_url: "https://github.com/brave/brave-browser/releases/tag/v1.104.16",
    published_at: "2026-03-25T16:00:00.000Z", checked_at: scanAt, release_platforms: ["Linux"],
  };
  const { state, delta, snapshot } = await feed(2, proof);
  state.runtime_report = {
    schema: 1, batch_id: snapshot.batch_id, version: proof.version, tag_sha: proof.tag_sha,
    browser_sha: proof.browser_sha, checked_at: scanAt, platform: "Linux", arch: "x64",
    profile: "fresh-en-US", sha256: "d".repeat(64), attempt: "1", run_id: "1200",
    results: PROBES.map((spec) => ({
      id: spec.id, baseline: "present", flag_id: spec.flagId ?? null,
      positive: spec.flag ? "present" : null, negative: spec.flag ? "absent" : null,
      enabled: spec.setting ? false : null,
    })),
  };
  return { state, delta, snapshot: buildQueueSnapshot(state, { now }) };
}

test("includes evidence metadata and retry age on either side of the strict 48-hour threshold", async () => {
  const { state, delta } = await runtimeFeed();
  for (const file of [state, state.last_run, delta]) file.pending_enrichment_pr_numbers = [2];
  state.pending_enrichment_since = { 2: "2026-03-28T06:17:00.000Z" };
  const snapshot = buildQueueSnapshot(state, { now });
  const mock = mockPublicFeed({ state, delta, snapshot });
  const report = await runMonitor(mock, now);
  expect(report).toMatchObject({
    ok: true, checkpoint: scanAt, schema_version: 1, pending: 1, oldest_pending_hours: 48,
    expected: 2, distinct: 2, stuck: 0, no_evidence: 1, proof: { version: "v1.104.16", checked_at: scanAt },
    upstream: 2, sampled: 2,
  });
  const late = await runMonitor(mock, new Date(now.getTime() + 1));
  expect(late).toMatchObject({ ok: false, checkpoint: scanAt, pending: 1, stuck: 1, distinct: 2 });
  expect(late.error).toContain("more than 48 hours");
  delete state.pending_enrichment_since;
  expect(await runMonitor(mock, now)).toMatchObject({ ok: true, oldest_pending_at: scanAt });
});

test("failure summary retains checkpoint and row counts when available", async () => {
  const data = await feed();
  const partial = await runMonitor(mockPublicFeed({ ...data, snapshot: null }), now);
  expect(partial).toMatchObject({ ok: false, checkpoint: scanAt, queue: null, no_evidence: null });
  const missingState = await runMonitor(mockPublicFeed({ ...data, state: null }), now);
  expect(missingState).toMatchObject({ ok: false, checkpoint: scanAt, queue: 1, pending: null });
  data.snapshot.prs.push(data.snapshot.prs[0]);
  const duplicate = await runMonitor(mockPublicFeed(data), now);
  expect(duplicate).toMatchObject({ ok: false, checkpoint: scanAt, expected: 1, queue: 2, distinct: 1 });
});

test("public monitor requires a runtime report but historical feed checks remain usable", async () => {
  const legacy = await feed();
  expect(checkFeed(legacy, now).checkpoint).toBe(scanAt);
  const result = await runMonitor(mockPublicFeed(legacy), now);
  expect(result).toMatchObject({ ok: false, checkpoint: scanAt, runtime: { status: "missing" } });
  expect(result.error).toContain("Runtime report missing");
});

test("monitor accepts a current canonical report and links its classified probe outcomes", async () => {
  const data = await runtimeFeed();
  const report = await runMonitor(mockPublicFeed(data), now);
  expect(report).toMatchObject({
    ok: true, checkpoint: scanAt, runtime: {
      status: "passed", checked_at: scanAt, version: "v1.104.16", platform: "Linux",
      checks: { shields: "default", "pinned-tabs": "setting" }, inconclusive: [],
      run_url: "https://github.com/iAnonymous3000/brave-nightly-tracker/actions/runs/1200/attempts/1",
    },
  });
});

test.each([
  ["missing checks", { results: [] }], ["wrong platform", { platform: "macOS" }],
  ["wrong release", { version: "v1.104.17" }], ["wrong source", { tag_sha: "f".repeat(40) }],
  ["different batch", { batch_id: "another-queue" }], ["bad hash", { sha256: "invalid" }],
  ["before proof", { checked_at: "2026-03-29T15:59:59.000Z" }],
  ["in the future", { checked_at: "2026-03-30T06:17:01.000Z" }],
])("monitor rejects runtime results with %s", async (_label, patch) => {
  const data = await runtimeFeed();
  Object.assign(data.state.runtime_report, patch);
  const report = await runMonitor(mockPublicFeed(data), now);
  expect(report).toMatchObject({ ok: false, runtime: { status: "invalid" } });
  expect(report.runtime.run_url).toBeUndefined();
});

test("a valid report expires at the shared reader threshold, even when the feed also expires", async () => {
  const data = await runtimeFeed();
  const deadline = Date.parse(scanAt) + 36 * 3_600_000;
  expect((await runMonitor(mockPublicFeed(data), new Date(deadline))).ok).toBe(true);
  const expired = await runMonitor(mockPublicFeed(data), new Date(deadline + 1));
  expect(expired).toMatchObject({ ok: false, runtime: { status: "expired", checked_at: scanAt } });
});

test("an inconclusive control fails monitoring even with a present baseline and complete results", async () => {
  const data = await runtimeFeed();
  data.state.runtime_report.results.find((item) => item.id === "pinned-tabs").negative = "present";
  const result = await runMonitor(mockPublicFeed(data), now);
  expect(result).toMatchObject({
    ok: false, sampled: 2, runtime: { status: "inconclusive", inconclusive: ["pinned-tabs"], checks: { "pinned-tabs": "inconclusive" } },
  });
  expect(result.error).toContain("pinned-tabs");
});

test("a runtime report matching one row cannot validate mixed release identities", async () => {
  const data = await runtimeFeed();
  const [first, second] = data.state.records;
  second.merge_commit_sha = "e".repeat(40);
  second.build_evidence = { ...first.build_evidence, browser_sha: "f".repeat(40), merge_sha: second.merge_commit_sha };
  data.snapshot = buildQueueSnapshot(data.state, { now });
  const result = await runMonitor(mockPublicFeed(data), now);
  expect(result).toMatchObject({ ok: false, runtime: { status: "invalid" } });
  expect(result.runtime.reason).toContain("single verified Linux release");
});

test.each([1, 2])("a schema %i report cannot omit checks for matched PRs", async (schema) => {
  const data = await runtimeFeed();
  const item = data.state.records[0];
  item.title = "Add the Spaces button";
  item.file_paths = ["browser/ui/views/frame/brave_tab_strip_region_view.cc"];
  Object.assign(data.state.runtime_report, { schema, generated: [] });
  data.snapshot = buildQueueSnapshot(data.state, { now });
  const report = await runMonitor(mockPublicFeed(data), now);
  expect(report.runtime.status).toBe("invalid");
  expect(report.ok).toBe(false);
});

test("the hosted monitor reads a real array registry through Contents and still rejects listings and stale cases", async () => {
  const { state, delta } = await runtimeFeed();
  const raw = state.runtime_report;
  const { version, browser_sha, tag_sha, run_id, attempt, checked_at, batch_id } = raw;
  const common = { version, browser_sha, tag_sha, run_id, attempt, checked_at, batch_id };
  raw.schema = 3;
  raw.retained = [{ id: "copy-selection" }];
  raw.results.forEach((item, i) => { item.binding = assertionBinding(PROBES[i]); });
  raw.generated = runtimeCases(state.records, raw.retained).map((spec) => ({
    id: spec.id, binding: assertionBinding(spec), baseline: "present",
    flag_id: null, positive: null, negative: null, enabled: null,
  }));
  state.portable_report = { ...common, schema: 2, results: [] };
  state.upstream_report = { ...common, schema: 1, results: upstreamTargets(state.records).map((row) => ({
    pr: row.pr_number, merge: row.merge_commit_sha, head: "4".repeat(40), jobs: { linux: "success" },
    paths: 0, compared: 0, matched: 0, added: 0, examples: [],
  })) };
  const snapshot = buildQueueSnapshot(state, { now });
  const { history } = updateHistory(snapshot, undefined, undefined, now);
  const monitor = (registry) => runMonitor(mockPublicFeed({ state, delta, snapshot }, {
    "verification-history": history, "regression-cases": registry,
  }), now);
  expect(await monitor(raw.retained)).toMatchObject({ ok: true, regression: { scans: 1, cases: 1, transitions: 0 } });
  expect(await monitor([])).toMatchObject({ ok: false, error: expect.stringMatching(/registry differs/) });
  expect(await monitor([{ name: "file.json", type: "file" }])).toMatchObject({
    ok: false, error: expect.stringMatching(/not a file/),
  });
});
