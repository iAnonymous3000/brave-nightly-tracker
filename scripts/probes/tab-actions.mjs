/* global chrome */
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { sendProbeKeys } from "./tabs/xvfb.mjs";

// Use only in a dedicated disposable browser. The extension has no host
// permissions. It provides access to native tab IDs and pin state, which
// Playwright alone cannot observe. All pages are fulfilled in memory.
export const tabFixtureOptions = {
  ignoreDefaultArgs: ["--disable-extensions"],
  args: ["--load-extension=" + fileURLToPath(new URL("./tabs", import.meta.url))],
};

export async function tabWorker(context, timeout = 6000) {
  const matches = (worker) => /^chrome-extension:\/\/[a-p]{32}\/tab-test\.js$/.test(worker.url());
  const worker = context.serviceWorkers().find(matches)
    || await context.waitForEvent("serviceworker", { predicate: matches, timeout });
  if (await worker.evaluate(() => chrome.runtime.getManifest().name) !== "Nightly Tracker disposable tab test") {
    throw new Error("Missing test extension.");
  }
  return worker;
}

const HOME = "https://nightly-tracker.invalid/pin";
const OTHER = "https://nightly-tracker.invalid/away";
const TITLE = "NightlyTrackerPinnedTabAway";
const fixture = "https://nightly-tracker.invalid/**";
const serve = (route) => route.fulfill({
  contentType: "text/html",
  body: route.request().url() === HOME
    ? '<title>NightlyTrackerPinnedTabHome</title><a href="/away">Navigate</a>'
    : "<title>" + TITLE + "</title>Other page",
});

async function pin(context, worker) {
  const page = await context.newPage();
  await page.goto(HOME);
  await page.bringToFront();
  const tab = await worker.evaluate(async () => {
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return chrome.tabs.update(active.id, { pinned: true });
  });
  if (!tab.pinned || !tab.active || page.url() !== HOME) throw new Error("Pin not established.");
  return { page, tab };
}

async function waitForTabs(worker, check) {
  for (let i = 0; i < 40; i++) {
    const tabs = await worker.evaluate(() => chrome.tabs.query({}));
    if (check(tabs)) return tabs;
    await delay(75);
  }
  throw new Error("Expected tab state was not reached.");
}

// #41994 and #42843. The operating system delivers Ctrl+W to Brave's
// window. page.close() and DOM key events do not exercise that shortcut.
export async function probeTabReset(context) {
  let step = "prepare the pinned tab and an unpinned companion";
  let companion, target;
  try {
    const worker = await tabWorker(context);
    await context.route(fixture, serve);
    companion = await context.newPage();
    const { page, tab } = await pin(context, worker);
    target = page;
    const cdp = await context.newCDPSession(page);
    step = "navigate away from the recorded pin";
    await page.getByRole("link", { name: "Navigate" }).click();
    await page.waitForURL(OTHER);
    const before = await cdp.send("Page.getNavigationHistory");
    if (before.currentIndex < 1 || before.entries[before.currentIndex - 1].url !== HOME) throw new Error();
    step = "deliver Ctrl+W to the focused test window on private Xvfb";
    await sendProbeKeys(page, TITLE, "ctrl+w");
    step = "confirm that Ctrl+W restored the original pin and activated an unpinned tab";
    await page.waitForURL(HOME);
    await waitForTabs(worker, (tabs) => tabs.some((t) => t.id === tab.id && t.pinned && !t.active && t.windowId === tab.windowId)
      && tabs.some((t) => t.windowId === tab.windowId && !t.pinned && t.active));
    step = "confirm the pin's previous navigation history was cleared";
    const after = await cdp.send("Page.getNavigationHistory");
    if (after.currentIndex !== 0 || after.entries.length !== 1 || after.entries[0].url !== HOME) throw new Error();
    return { state: "present", detail: "Ctrl+W restored the pinned URL, cleared history, retained the pin and activated an unpinned tab." };
  } catch {
    return { state: "inconclusive", detail: `Could not ${step}.` };
  } finally {
    await target?.close().catch(() => {});
    await companion?.close().catch(() => {});
    await context.unroute(fixture, serve).catch(() => {});
  }
}

// #42858. Observe a duplicate, then activate the original in a second
// window. Verify the same live tab moved and both copies stayed pinned.
export async function probeSharedDuplicate(context) {
  let step = "load the shared pin setting";
  let settings, target, worker, second, copy, changed;
  try {
    settings = await context.newPage();
    await settings.goto("chrome://settings/appearance");
    const tabs = settings.locator("settings-brave-appearance-tabs");
    await tabs.locator('settings-toggle-button[pref-key="brave.tabs.middle_click_close_tab_enabled"] cr-toggle')
      .waitFor({ state: "visible" });
    const toggle = tabs.locator('settings-toggle-button[pref-key="brave.tabs.shared_pinned_tab"] cr-toggle');
    const gate = await tabs.evaluate((el) => el.isSharedPinnedTabsEnabled_?.());
    const disabled = gate === false && await toggle.count() === 0;
    let enabled;
    if (!disabled) {
      await toggle.waitFor({ state: "visible" });
      enabled = await toggle.evaluate((control) => control.checked);
      if (typeof enabled !== "boolean") throw new Error();
      if (!enabled) {
        await toggle.click();
        changed = toggle;
      }
      if (!await toggle.evaluate((control) => control.checked)) throw new Error();
    }

    step = "duplicate a pinned tab";
    worker = await tabWorker(context);
    await context.route(fixture, serve);
    const { page, tab } = await pin(context, worker);
    target = page;
    const [duplicate, created] = await Promise.all([
      context.waitForEvent("page"),
      worker.evaluate((id) => chrome.tabs.duplicate(id), tab.id),
    ]);
    copy = created;
    await duplicate.waitForURL(HOME);
    if (!copy.pinned || copy.id === tab.id || copy.windowId !== tab.windowId
      || await duplicate.title() !== "NightlyTrackerPinnedTabHome") throw new Error();
    step = "open another normal window";
    second = await worker.evaluate(() => chrome.windows.create({ url: "about:blank", type: "normal" }));
    const inSecond = (t) => t.windowId === second.id && t.pinned;
    if (disabled) {
      // A hidden setting alone cannot prove that sharing stopped. Wait for
      // the second window to finish loading, then recheck both windows.
      step = "confirm both pins stayed local with the sharing flag disabled";
      let stable = 0;
      await waitForTabs(worker, (rows) => {
        if (rows.some(inSecond)) throw new Error();
        const ready = rows.some((t) => t.windowId === second.id && t.active && t.status === "complete")
          && [tab.id, copy.id].every((id) => rows.some((t) => t.id === id && t.pinned && t.windowId === tab.windowId));
        stable = ready ? stable + 1 : 0;
        return stable === 3;
      });
      return { state: "absent", detail: "With the flag disabled, both pins stayed in the original window and the second window had no pins." };
    }
    step = "confirm both shared pins appeared in another normal window";
    const mirrored = await waitForTabs(worker, (rows) => rows.filter(inSecond).length === 2);
    const standby = mirrored.find((t) => inSecond(t) && t.index === tab.index);
    if (!standby || standby.active || standby.id === tab.id) throw new Error();

    step = "transfer the original live pin while retaining the duplicate";
    await worker.evaluate((id) => chrome.tabs.update(id, { active: true }), standby.id);
    await waitForTabs(worker, (rows) => rows.some((t) => inSecond(t) && t.active && t.id === tab.id)
      && rows.some((t) => t.id === copy.id && t.pinned && t.windowId === tab.windowId)
      && rows.filter(inSecond).length === 2
      && rows.filter((t) => t.windowId === tab.windowId && t.pinned).length === 2);
    if (await page.title() !== "NightlyTrackerPinnedTabHome" || page.url() !== HOME) throw new Error();
    return { state: "present", enabled, detail: "With sharing on, duplicating a pin and activating the original in a second window kept both tabs pinned." };
  } catch {
    return { state: "inconclusive", detail: `Could not ${step}.` };
  } finally {
    if (second) await worker.evaluate((id) => chrome.windows.remove(id), second.id).catch(() => {});
    if (copy) await worker.evaluate((id) => chrome.tabs.remove(id), copy.id).catch(() => {});
    await target?.close().catch(() => {});
    if (changed && await changed.evaluate((control) => control.checked).catch(() => false)) {
      await changed.click().catch(() => {});
    }
    await settings?.close().catch(() => {});
    await context.unroute(fixture, serve).catch(() => {});
  }
}
