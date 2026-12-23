import { alreadyApplied, matchesChange, planImport, planScan, reviewViews } from "./review-queue.js";
import { batch } from "../../tests/e2e/feed.js";
import { fetchPublishedFeed, fetchPublishedReport } from "./published-feed.js";

const empty = () => ({ records: [], pending: [], scanHistory: [], revision: 0, warnings: [] });

test("receipts require the actual rows and a retry repairs a partial legacy queue once", () => {
  const artifact = batch();
  const first = planImport(artifact, empty());
  expect(alreadyApplied(artifact, first)).toBe(true);
  const partial = { ...first, records: first.records.slice(1) };
  expect(alreadyApplied(artifact, partial)).toBe(false);
  const repaired = planImport(artifact, partial);
  expect(repaired.records).toHaveLength(5);
  expect(repaired.scanHistory).toHaveLength(1);
  expect(repaired.pending).toEqual([12]);
  expect(alreadyApplied(artifact, repaired)).toBe(true);
  expect(() => planImport(batch(30), repaired)).toThrow(/newer snapshot/);
});

test("a failed manual search never advances the queue, even if it returned some rows", () => {
  const prior = planImport(batch(30), empty());
  const result = { mergedRecords: [], scanAt: batch().generated_at, checkpointSafe: false };
  expect(() => planScan(result, prior, batch().merged_since, false)).toThrow(/Previous queue preserved/);
  expect(prior.records).toHaveLength(3);
  expect(prior.pending).toEqual([12]);
});

test("manual and scheduled clocks do not roll each other back", () => {
  const artifact = batch();
  const prior = planImport(batch(30), empty());
  const scanAt = "2026-12-22T21:30:00.000Z";
  const manual = planScan({
    checkpointSafe: true, scanAt, pendingEnrichmentPrNumbers: [12],
    nextHistory: prior.scanHistory, mergedRecords: prior.records, warnings: ["Retry required"],
  }, prior, "2026-12-16T00:00:00.000Z", false);
  const next = planImport(artifact, manual);
  expect(next.lastFetch).toBe(scanAt);
  expect(next.coverage.through).toBe(scanAt);
  expect(next.coverage.publishedAt).toBe(artifact.generated_at);
  expect(next.warnings).toContain("Retry required");
  expect(next.pending).toEqual([12]);
});

test("grouped search includes uplifts and reverts invalidate even a proven merge", () => {
  const current = planImport(batch(), empty());
  const views = reviewViews(current.records, current.coverage);
  expect(views.source.map((p) => p.pr_number)).toEqual([10]);
  expect(matchesChange(views.source[0], "Uplift settings")).toBe(true);
  const revert = { ...current.records[0], title: "Revert settings", pr_number: 900, body_excerpt: "Reverts #10" };
  const changed = reviewViews([...current.records, revert], null);
  expect(changed.source).toHaveLength(0);
  expect(changed.changes.some((pr) => pr.pr_number === 10)).toBe(false);
  expect(changed.review.some((pr) => pr.pr_number === 10)).toBe(true);
});

test("the public fallback has no headers, credentials, redirects or token after API exhaustion", async () => {
  const artifact = batch();
  const get = vi.fn().mockResolvedValueOnce(new Response("{}", {
    status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-limit": "60" },
  })).mockResolvedValueOnce(Response.json(artifact));
  expect(await fetchPublishedFeed({ token: "fake-in-memory" }, get)).toEqual(artifact);
  const [url, options] = get.mock.calls[1];
  expect(url).toBe("https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/queue-snapshot.json");
  expect(options).toMatchObject({ credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" });
  expect(options.headers).toBeUndefined();
});

test("late indexed merges stay visible under overlapping manual and rolling windows", () => {
  const old = planImport(batch(30), empty());
  const extra = { ...old.records[0], pr_number: 50, merged_at_full: "2026-12-20T16:00:00.000Z",
    last_scanned_at: "2026-12-22T21:15:00.000Z" };
  const fresh = planScan({
    checkpointSafe: true, scanAt: extra.last_scanned_at, nextHistory: old.scanHistory,
    mergedRecords: [...old.records, extra], warnings: [],
  }, old, "2026-12-16T00:00:00.000Z", false);
  expect(fresh.coverage.ids).toContain(50);
  const next = planImport(batch(), fresh, Array.from({ length: 500 }, (_, i) => i + 1000));
  expect(next.coverage.ids).toContain(50);
  expect(reviewViews(next.records, next.coverage).recentCount).toBe(6);
});

test("a long absence is recorded as a gap without claiming the missing weeks", () => {
  const old = planImport(batch(30), empty());
  old.coverage.through = "2026-11-28T00:00:00.000Z";
  const current = planImport(batch(), old);
  expect(current.coverage.gaps[0]).toContain("2026-11-28");
  expect(current.coverage.from).toBe(batch().merged_since);
});

test.each([403, 429, 503, "blocked", "timeout"])("report fallback handles %s without forwarding credentials", async (status) => {
  const get = vi.fn();
  if (typeof status === "number") get.mockResolvedValueOnce(new Response("{}", { status }));
  else get.mockRejectedValueOnce(status === "timeout" ? new DOMException("timed out", "TimeoutError") : new TypeError("Failed to fetch"));
  get.mockResolvedValueOnce(Response.json({ schema: 1 }));
  expect(await fetchPublishedReport("platforms/Windows", get)).toEqual({ schema: 1 });
  const [url, options] = get.mock.calls[1];
  expect(url).toBe("https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/platforms/Windows.json");
  expect(options.headers).toBeUndefined();
  expect(options.credentials).toBe("omit");
});

test("missing, invalid and unsupported reports cannot be replaced with a fallback", async () => {
  const get = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 404 })).mockResolvedValueOnce(new Response("invalid"));
  await expect(fetchPublishedFeed({}, get)).rejects.toThrow(/GitHub request failed/);
  await expect(fetchPublishedFeed({}, get)).rejects.toThrow(/not valid JSON/);
  expect(() => fetchPublishedReport("../queue-snapshot", get)).toThrow(/Unknown public report/);
  expect(get).toHaveBeenCalledTimes(2);
});
