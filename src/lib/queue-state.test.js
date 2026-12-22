import {
  dismissScanWarning, exportAnnotations, loadQueueState, patchAnnotations, patchForAnnotation,
  queueStorageKey, recoverArchivedReviews, restoreAnnotations, sanitizeStoredRecords, saveScan,
} from "./queue-state.js";
import { STORAGE_KEYS } from "./tracker-core.js";

describe("queue storage boundary", () => {
  afterEach(() => { vi.useRealTimers(); });

  beforeEach(() => {
    const store = new Map();
    Object.defineProperty(window, "localStorage", { configurable: true, value: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value),
    } });
  });

  test("isolates sample records and triage while keeping settings shared", async () => {
    window.localStorage.setItem(STORAGE_KEYS.cache, JSON.stringify([{ pr_number: 100, title: "Live" }]));
    window.localStorage.setItem(STORAGE_KEYS.starred, "[100]");
    window.localStorage.setItem(queueStorageKey(STORAGE_KEYS.cache, true), JSON.stringify([{ pr_number: 200, title: "Sample" }]));
    window.localStorage.setItem(queueStorageKey(STORAGE_KEYS.starred, true), "[200]");
    const live = await loadQueueState(false);
    const sample = await loadQueueState(true);
    expect(live.records.map((pr) => pr.pr_number)).toEqual([100]);
    expect(sample.records.map((pr) => pr.pr_number)).toEqual([200]);
    expect([...live.starred]).toEqual([100]);
    expect([...sample.starred]).toEqual([200]);
    expect(queueStorageKey(STORAGE_KEYS.settings, true)).toBe(STORAGE_KEYS.settings);
  });

  test("archive recovery adds only missing saved items without claiming a scan", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T22:00:00Z"));
    const { batch } = await import("../../tests/e2e/feed.js");
    const { buildNextScheduledScanState } = await import("./scheduled-scan.js");
    const feed = batch();
    const archive = buildNextScheduledScanState({
      mergedSince: feed.merged_since, scanAt: feed.generated_at, result: {
        mergedRecords: feed.prs, incomingCount: feed.prs.length, checkpointSafe: true,
        nextHistory: [{ ...feed.latest_scan, scanned_at: feed.generated_at, id: feed.generated_at }],
      },
    });
    window.localStorage.setItem(STORAGE_KEYS.starred, "[10,11,99]");
    window.localStorage.setItem(STORAGE_KEYS.cache, JSON.stringify([{ pr_number: 10, title: "Existing" }]));
    expect(await recoverArchivedReviews(async () => ({ ...archive, owner: "wrong" }))).toMatchObject({ ok: false });
    expect(await recoverArchivedReviews(async () => archive)).toMatchObject({ ok: true, count: 1, missing: 1 });
    const queue = await loadQueueState(false);
    expect(queue.records.map((pr) => pr.pr_number)).toEqual([10, 11]);
    expect(queue.records[0].title).toBe("Existing");
    expect(queue.scanHistory).toEqual([]);
    expect(queue.lastFetch).toBeNull();
  });

  test("rejects invalid IDs and unsafe URLs without inventing merge or first-seen evidence", () => {
    const result = sanitizeStoredRecords([null, { pr_number: true }, { pr_number: -3 },
      { pr_number: 12, title: "Old" }, { pr_number: "12", title: {}, url: "javascript:alert(1)",
        body: "private full body", related_prs: [{}], base_branch: {}, nightly_intent_milestone: 12, labels: [null, "label", "label"], is_feature: "false", confidence: "unknown" }]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ pr_number: 12, title: "PR #12", url: "https://github.com/brave/brave-core/pull/12",
      labels: ["label"], is_feature: false, confidence: 0, merged_at_full: null, first_seen_at: null });
    expect(result[0]).not.toHaveProperty("body");
    expect(result[0]).not.toHaveProperty("related_prs");
    expect(result[0]).toMatchObject({ base_branch: null, nightly_intent_milestone: null });
  });

  test("reports corrupt storage without deleting the recoverable original", async () => {
    window.localStorage.setItem(STORAGE_KEYS.cache, "{broken");
    const onError = vi.fn();
    expect((await loadQueueState(false, { onError })).records).toEqual([]);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ label: "PR cache" }));
    expect(window.localStorage.getItem(STORAGE_KEYS.cache)).toBe("{broken");
  });
  const stamp = "2026-12-21T16:01:02.000Z";
  const receipt = { scanned_at: stamp, new_pr_numbers: [100], updated_pr_numbers: [] };
  const scan = {
    revision: 0, records: [{ pr_number: 100, title: "Title" }], lastFetch: new Date(stamp),
    warnings: ["Retry pending"], scanHistory: [receipt], pending: [100],
    coverage: { from: "2026-12-20T16:00:00.000Z", through: stamp, source: "scheduled", complete: true },
  };

  test("migrates only backed receipts, deriving the missing import timestamp", async () => {
    localStorage.setItem(STORAGE_KEYS.scanHistory, JSON.stringify([receipt]));
    expect((await loadQueueState(false)).scanHistory).toEqual([]);
    localStorage.setItem(STORAGE_KEYS.cache, JSON.stringify(scan.records));
    const repaired = await loadQueueState(false);
    expect(repaired.lastFetch).toEqual(new Date(stamp));
    expect(repaired.scanHistory).toEqual([receipt]);
    localStorage.setItem(STORAGE_KEYS.cache, JSON.stringify([{ pr_number: 100, last_scanned_at: "2026-01-01" }]));
    expect((await loadQueueState(false)).scanHistory).toEqual([]);
  });

  test("rolling imports keep their receipt even when individual observations predate the batch", async () => {
    const older = "2026-12-20T16:30:00.000Z";
    const snapshot = { ...scan, records: [{ ...scan.records[0], last_scanned_at: older }] };
    expect(await saveScan(false, snapshot)).toMatchObject({ ok: true });
    expect((await loadQueueState(false)).scanHistory).toEqual([receipt]);
  });

  test("invalid scan coverage never replaces the previous queue", async () => {
    await saveScan(false, scan);
    for (const invalid of [{ ids: {} }, { through: "bad" }, { gaps: "bad" }, { source: "unverified" }]) {
      expect(await saveScan(false, { ...scan, revision: 1, coverage: { ...scan.coverage, ...invalid } }))
        .toMatchObject({ ok: false });
    }
    expect(await loadQueueState(false)).toMatchObject({ ...scan, revision: 1 });
  });

  test("rapid changes keep order while the adapter is opening", async () => {
    const writes = [
      patchAnnotations(false, { starred: { 11: true, 12: true } }),
      patchAnnotations(false, { starred: { 13: true } }),
      patchAnnotations(false, { starred: { 11: false } }),
    ];
    const q = await loadQueueState(false);
    expect((await Promise.all(writes)).every((result) => result.ok)).toBe(true);
    expect(q.starred).toEqual(new Set([12, 13]));
  });

  test("a quota failure cannot record an import, and the whole scan can be retried", async () => {
    const original = localStorage.setItem;
    localStorage.setItem = () => { throw new Error("Quota exceeded"); };
    expect(await saveScan(false, scan)).toMatchObject({ ok: false, error: "Quota exceeded" });
    expect(await loadQueueState(false)).toMatchObject({ records: [], scanHistory: [], revision: 0 });
    localStorage.setItem = original;
    expect(await saveScan(false, scan)).toMatchObject({ ok: true, revision: 1 });
    expect(await loadQueueState(false)).toMatchObject({ ...scan, revision: 1 });
    expect(await saveScan(false, scan)).toMatchObject({ ok: false, conflict: true });
    expect(await dismissScanWarning(false, "Retry pending")).toMatchObject({ ok: true });
    expect(await loadQueueState(false)).toMatchObject({ warnings: [], pending: [100], revision: 1 });
    expect(await loadQueueState(true)).toMatchObject({ records: [], scanHistory: [], revision: 0 });
  });

  test("never resurrects the legacy state when the primary database becomes unavailable", async () => {
    localStorage.setItem("brave-nightly-v4:live:migrated", "1");
    localStorage.setItem(STORAGE_KEYS.starred, "[100]");
    const onError = vi.fn();
    const live = await loadQueueState(false, { onError });
    expect(live.unavailable).toBe(true);
    expect(live.starred.size).toBe(0);
    expect(onError).toHaveBeenCalledOnce();
    expect((await patchAnnotations(false, { starred: { 99: true } })).ok).toBe(false);
    expect(localStorage.getItem(STORAGE_KEYS.starred)).toBe("[100]");
    expect((await loadQueueState(true)).unavailable).toBe(false);
  });

  test("changes only the edited IDs and override fields, even for a stale local view", async () => {
    await patchAnnotations(false, {
      starred: { 1: true, 2: true }, reviewed: { 1: stamp },
      overrides: { 2: { impact: "low", category: "Brave Wallet" } },
    });
    await patchAnnotations(false, patchForAnnotation(STORAGE_KEYS.starred, [1], [3]));
    await patchAnnotations(false, patchForAnnotation("overrides", { 2: { impact: "low" } }, {}));
    await patchAnnotations(false, patchForAnnotation("reviewed", { 1: stamp }, {}));
    const saved = await loadQueueState(false);
    expect(saved.starred).toEqual(new Set([2, 3]));
    expect(saved.overrides).toEqual({ 2: { category: "Brave Wallet" } });
    expect(saved.reviewed).toEqual({});
  });

  test("a review backup round trips without queue contents and merges with newer decisions", async () => {
    localStorage.setItem(STORAGE_KEYS.githubToken, JSON.stringify("legacy token"));
    localStorage.setItem(STORAGE_KEYS.cache, JSON.stringify(scan.records));
    await patchAnnotations(false, { seen: { 7: true }, starred: { 8: true },
      reviewed: { 8: stamp }, overrides: { 7: { category: "Brave Wallet", impact: "high" } } });
    const backup = await exportAnnotations(false);
    expect(backup).toMatchObject({ ok: true, count: 2 });
    expect(backup.text).not.toMatch(/Title|legacy token/);
    const newer = "2026-12-22T14:00:00.000Z";
    await patchAnnotations(false, { seen: { 7: false }, starred: { 8: false, 9: true },
      reviewed: { 8: newer }, overrides: { 7: { category: null, impact: "medium" } } });
    expect((await restoreAnnotations(true, backup.text)).ok).toBe(false);
    expect(await restoreAnnotations(false, backup.text)).toMatchObject({ ok: true, count: 2 });
    const restored = await loadQueueState(false);
    expect(restored.seen).toEqual(new Set([7]));
    expect(restored.starred).toEqual(new Set([8, 9]));
    expect(restored.reviewed).toEqual({ 8: newer });
    expect(restored.overrides).toEqual({ 7: { category: "Brave Wallet", impact: "medium" } });
    expect(restored.records[0].title).toBe("Title");
  });

  test("refuses malformed backups before touching any edits", async () => {
    const data = JSON.parse((await exportAnnotations(false)).text);
    const invalid = [{ repo: "another" }, { version: 2 }, { token: "x" }, { seen: [1, 1] },
      { starred: ["2"] }, { reviewed: { 1: "not a date" } }, { overrides: { 1: { impact: "urgent" } } }];
    for (const change of invalid) {
      const backup = JSON.stringify({ ...data, seen: [5], ...change });
      expect((await restoreAnnotations(false, backup)).ok).toBe(false);
      expect((await loadQueueState(false)).seen.size).toBe(0);
    }
  });
});
