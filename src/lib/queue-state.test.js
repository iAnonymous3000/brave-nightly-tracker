import { loadQueueState, queueStorageKey, sanitizeStoredRecords } from "./queue-state.js";
import { STORAGE_KEYS } from "./tracker-core.js";

describe("queue storage boundary", () => {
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

  test("rejects invalid IDs and unsafe URLs without inventing merge or first-seen evidence", () => {
    const result = sanitizeStoredRecords([null, { pr_number: true }, { pr_number: -3 },
      { pr_number: 12, title: "Old" }, { pr_number: "12", title: {}, url: "javascript:alert(1)",
        body: "private full body", labels: [null, "label", "label"], is_feature: "false", confidence: "unknown" }]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ pr_number: 12, title: "PR #12", url: "https://github.com/brave/brave-core/pull/12",
      labels: ["label"], is_feature: false, confidence: 0, merged_at_full: null, first_seen_at: null });
    expect(result[0]).not.toHaveProperty("body");
  });

  test("reports corrupt storage without deleting the recoverable original", async () => {
    window.localStorage.setItem(STORAGE_KEYS.cache, "{broken");
    const onError = vi.fn();
    expect((await loadQueueState(false, { onError })).records).toEqual([]);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ label: "PR cache" }));
    expect(window.localStorage.getItem(STORAGE_KEYS.cache)).toBe("{broken");
  });
});
