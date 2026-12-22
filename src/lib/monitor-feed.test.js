// @vitest-environment node
import { checkFeed, comparePublicMerges, readPublicFeed, runMonitor } from "../../scripts/monitor-feed.mjs";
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

function mockPublicFeed({ state, delta, snapshot }) {
  const files = {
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

test("includes evidence metadata and retry age on either side of the strict 48-hour threshold", async () => {
  const proof = {
    version: "v1.104.16", status: "included", tag_sha: "a".repeat(40), browser_sha: "b".repeat(40),
    merge_sha: "c".repeat(40), release_url: "https://github.com/brave/brave-browser/releases/tag/v1.104.16",
    published_at: "2026-03-25T16:00:00.000Z", checked_at: scanAt,
  };
  const { state, delta } = await feed(2, proof);
  for (const file of [state, state.last_run, delta]) file.pending_enrichment_pr_numbers = [2];
  state.pending_enrichment_since = { 2: "2026-03-28T06:17:00.000Z" };
  const snapshot = buildQueueSnapshot(state, { now });
  const mock = mockPublicFeed({ state, delta, snapshot });
  const report = await runMonitor(mock, now);
  expect(report).toMatchObject({
    ok: true, checkpoint: scanAt, schema_version: 1, pending: 1, oldest_pending_hours: 48,
    expected: 2, distinct: 2, stuck: 0, no_evidence: 1, proof: { version: proof.version, checked_at: scanAt },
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
