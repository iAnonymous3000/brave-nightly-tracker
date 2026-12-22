import { expect, test } from "@playwright/test";

// Exercise the storage API directly in Chromium, independent of the UI and
// of whether Playwright serves the Vite dev server or a production build.
async function openStore(page) {
  await page.route("**/queue-test/*", (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop();
    if (!name) return route.fulfill({ contentType: "text/html", body: "<title>Queue store</title>" });
    if (!/^[a-z-]+\.js$/.test(name)) return route.abort();
    return route.fulfill({ contentType: "text/javascript", path: `src/lib/${name}` });
  });
  await page.goto("/queue-test/");
  await page.evaluate(async () => { window.queueApi = await import("./queue-state.js"); });
}

test("two tabs preserve separate edits and reject a stale scan", async ({ context, page }) => {
  const other = await context.newPage();
  await Promise.all([openStore(page), openStore(other)]);
  await page.evaluate(() => {
    window.events = [];
    window.queueApi.watchQueue(false, (part) => window.events.push(part));
  });
  const changes = await Promise.all([
    page.evaluate(() => window.queueApi.patchAnnotations(false, {
      starred: { 10: true }, overrides: { 10: { impact: "high" } },
    })),
    other.evaluate(() => window.queueApi.patchAnnotations(false, {
      starred: { 20: true }, overrides: { 10: { category: "Brave Wallet" } },
    })),
  ]);
  expect(changes.every((result) => result.ok)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.events)).toEqual(["annotations"]);
  const state = await page.evaluate(async () => {
    const q = await window.queueApi.loadQueueState(false);
    return { stars: [...q.starred], edits: q.overrides };
  });
  expect(state).toEqual({ stars: [10, 20], edits: { 10: { impact: "high", category: "Brave Wallet" } } });

  const scan = {
    revision: 0, records: [{ pr_number: 10 }], lastFetch: "2026-01-01T14:00:00.000Z",
    scanHistory: [], pending: [10], warnings: ["Retry needed"],
  };
  expect(await page.evaluate((s) => window.queueApi.saveScan(false, s), scan)).toMatchObject({ ok: true, revision: 1 });
  expect(await other.evaluate((s) => window.queueApi.saveScan(false, { ...s, records: [] }), scan))
    .toMatchObject({ ok: false, conflict: true });
  const saved = await other.evaluate(async () => {
    const q = await window.queueApi.loadQueueState(false);
    return [q.records.length, q.pending, q.warnings, [...q.starred]];
  });
  expect(saved).toEqual([1, [10], ["Retry needed"], [10, 20]]);
});

test("interrupted migration or scan can be retried without false import receipts", async ({ page }) => {
  await openStore(page);
  const result = await page.evaluate(async () => {
    const { loadQueueState, saveScan } = window.queueApi;
    const stamp = "2026-01-01T14:00:00.000Z";
    const receipt = { scanned_at: stamp, new_pr_numbers: [10], updated_pr_numbers: [] };
    localStorage.setItem("brave-nightly-v3:scan-history", JSON.stringify([receipt]));
    localStorage.setItem("brave-nightly-v3:starred", "[10]");
    const original = IDBObjectStore.prototype.put;
    function abortOn(target) {
      IDBObjectStore.prototype.put = function (value, key) {
        if (key === target) throw new DOMException("Simulated quota error", "QuotaExceededError");
        return original.call(this, value, key);
      };
    }
    abortOn("live:annotations");
    const interrupted = await loadQueueState(false);
    IDBObjectStore.prototype.put = original;
    const migrated = await loadQueueState(false);
    localStorage.setItem("brave-nightly-v3:starred", "[99]");
    const scan = { records: [{ pr_number: 10 }], revision: 0, scanHistory: [receipt], lastFetch: stamp };
    abortOn("live:scan");
    const failed = await saveScan(false, scan);
    IDBObjectStore.prototype.put = original;
    const previous = await loadQueueState(false);
    const retry = await saveScan(false, scan);
    const next = await loadQueueState(false);
    return {
      interrupted: interrupted.unavailable, migrationRecovered: !migrated.unavailable,
      failed: failed.ok, before: [previous.records.length, previous.scanHistory.length, ...previous.starred],
      retry: retry.ok, after: [next.records.length, next.scanHistory.length, next.lastFetch.toISOString()],
    };
  });
  expect(result).toEqual({
    interrupted: true, migrationRecovered: true, failed: false, before: [0, 0, 10],
    retry: true, after: [1, 1, "2026-01-01T14:00:00.000Z"],
  });
});
