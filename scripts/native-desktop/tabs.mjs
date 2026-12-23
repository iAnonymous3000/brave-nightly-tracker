/* global chrome */
import { setTimeout as delay } from "node:timers/promises";
import { tabWorker } from "../probes/tab-actions.mjs";

const appearance = "chrome://settings/appearance";

async function settings(context) {
  const page = await context.newPage();
  await page.goto(appearance);
  if (page.url() !== appearance) throw new Error("Missing tab settings.");
  return page;
}

async function setPref(page, key, value) {
  const changed = await page.evaluate(([name, next]) => new Promise((resolve) => {
    setTimeout(() => resolve(false), 4000);
    chrome.settingsPrivate.setPref(name, next, "", (ok) => {
      chrome.settingsPrivate.getPref(name, (pref) => resolve(ok && pref?.key === name && pref.value === next));
    });
  }), [key, value]);
  if (!changed) throw new Error("Tab preference unavailable.");
  console.log("Confirmed tab preference", key, value);
}

// Read only the native browser window in our throwaway profile. No titles,
// addresses, accessibility trees or identifiers leave the runner.
async function nativeTree(page) {
  await page.goto("chrome://accessibility/");
  if (process.platform === "linux") {
    const native = page.locator("input#native");
    if (!await native.isChecked() && await native.isEnabled()) await native.check();
    if (!await native.isChecked()) throw new Error("Native browser tree unavailable.");
  }
  const refresh = page.locator('button[id^="browser_"][id$="-showOrRefreshTree"]');
  const output = page.locator('pre[id^="browser_"][id$="-tree"]');
  for (const ms of [450, 500, 1000]) {
    await delay(ms);
    const old = await output.count() ? await output.elementHandle() : null;
    try {
      await refresh.click();
      if (old) await page.waitForFunction((node) => !node.isConnected, old, { timeout: 2000 });
    } finally {
      await old?.dispose();
    }
    const tree = await output.innerText();
    if (tree.includes("class_name=BraveTab ")) {
      console.log("Tab geometry", JSON.stringify({
        container: visible(tree, "BraveTabContainer").map(bounds),
        tabs: visible(tree, "BraveTab").map(bounds).slice(0, 8),
        scrollButtons: nodes(tree, "BraveTabStripScrollButton").map((line) => !line.includes("INVISIBLE")),
        vertical: visible(tree, "BraveVerticalTabStripRegionView").length,
      }));
      return tree;
    }
  }
  throw new Error("Incomplete tab strip.");
}

function bounds(line) {
  const match = line.match(/\((-?\d+),\s*(-?\d+)\)-\((\d+),\s*(\d+)\)/);
  if (!match) return null;
  const [, x, y, w, h] = match.map(Number);
  return { x, y, w, h };
}

function nodes(tree, name) {
  return tree.split("\n").filter((line) => line.includes("class_name=" + name + " "));
}

function visible(tree, name) {
  return nodes(tree, name).filter((line) => !line.includes("INVISIBLE") && bounds(line)?.w && bounds(line)?.h);
}

const labels = ["pin", "first", "second", "last"].map((name) => "about:blank#tracker-" + name);

export function restoredGroup(tabs, tree) {
  if (tabs.length !== 5 || !tabs[4].active || !tabs.every((tab, i) =>
    tab.index === i && tab.windowId === tabs[0].windowId && tab.pinned === (i === 0)
    && (i === 1 || i === 2 ? tab.groupId >= 0 && tab.groupId === tabs[1].groupId : tab.groupId === -1))) return false;
  const rows = visible(tree, "BraveTab");
  if (rows.length !== 5 || visible(tree, "BraveVerticalTabStripRegionView").length !== 1) return false;
  return labels.every((name, i) => rows[i].includes("name=" + name + " ")
    && bounds(rows[i]).y + bounds(rows[i]).h <= bounds(rows[i + 1]).y);
}

const query = (worker) => worker.evaluate(() => chrome.tabs.query({}));

// Mirror PRE_RestoreActiveTabAfterLeadingGroup. Like the upstream browser
// test, Playwright appends an extra blank startup tab on the second launch.
export async function verticalRestore({ session }) {
  await session(async (context) => {
    const page = await settings(context);
    await setPref(page, "brave.tabs.vertical_tabs_enabled", true);
    await setPref(page, "session.restore_on_startup", 1);
    for (const extra of context.pages()) if (extra !== page) await extra.close();
    await page.goto(labels[0]);
    for (const url of labels.slice(1)) await (await context.newPage()).goto(url);
    const worker = await tabWorker(context);
    await worker.evaluate(async () => {
      const tabs = await chrome.tabs.query({});
      if (tabs.length !== 4) throw new Error("Expected four fixture tabs.");
      await chrome.tabs.update(tabs[0].id, { pinned: true });
      await chrome.tabs.group({ tabIds: [tabs[1].id, tabs[2].id] });
      await chrome.tabs.update(tabs[3].id, { active: true });
    });
    const tabs = await query(worker);
    if (!tabs[0].pinned || !tabs[3].active || tabs[1].groupId < 0
      || tabs[1].groupId !== tabs[2].groupId) throw new Error("Incomplete synthetic tab group.");
    await delay(650);
  });
  return session(async (context) => {
    const worker = await tabWorker(context);
    const blank = context.pages().find((page) => page.url() === "about:blank");
    if (!blank) return "inconclusive";
    const tree = await nativeTree(blank);
    const tabs = await query(worker);
    if (!restoredGroup(tabs, tree)) {
      console.warn("Unexpected restored layout", tabs.length, tabs.findIndex((tab) => tab.active),
        tabs.filter((tab) => tab.pinned).length, tabs.filter((tab) => tab.groupId >= 0).length);
      return "unobserved";
    }
    await blank.close();
    const remaining = await query(worker);
    return remaining.length === 4 && remaining[3].id === tabs[3].id && remaining[3].active ? "passed" : "unobserved";
  });
}

// Change available tab width with a real group header instead of injecting a
// mock layout callback. Require the tab container itself to stay the same size.
export function stripGeometry(tree) {
  const buttons = nodes(tree, "BraveTabStripScrollButton");
  const containers = visible(tree, "BraveTabContainer");
  const tabs = visible(tree, "BraveTab").map(bounds);
  if (buttons.length !== 2 || buttons.some((line) => !line.includes("INVISIBLE"))
    || containers.length !== 1 || tabs.length !== 8 || visible(tree, "BraveVerticalTabStripRegionView").length) return null;
  const { w, h } = bounds(containers[0]);
  if (!tabs.every((tab, index) => tab.x >= 0 && tab.x + tab.w <= w && tab.y === tabs[0].y
    && (!index || tab.x > tabs[index - 1].x))) return null;
  return { w, h, tabs };
}

export function stripOutcome(before, grouped, after) {
  if (!before || !grouped || !after) return "inconclusive";
  if (JSON.stringify(before) !== JSON.stringify(after) || before.w !== grouped.w || before.h !== grouped.h) return "inconclusive";
  const gap = ({ tabs }) => tabs[2].x - tabs[1].x - tabs[1].w;
  return gap(grouped) > gap(before) && before.tabs.every((tab, i) => tab.w > grouped.tabs[i].w)
    ? "passed" : "unobserved";
}

// A slow extension or diagnostics page may time out before any measurement.
// Only that setup failure can start over, with a new disposable profile.
// Never retry an observation, a malformed layout or a failed assertion.
export async function withTabSetupRetry(launch) {
  let measured = false;
  const markMeasured = () => { measured = true; };
  try {
    return await launch(markMeasured);
  } catch (error) {
    if (measured || error?.name !== "TimeoutError") throw error;
    console.warn("Horizontal tab setup timed out before measurement. Starting one fresh profile.");
    return launch(markMeasured);
  }
}

export async function horizontalTabs({ session }, markMeasured) {
  return session(async (context) => {
    const page = await settings(context);
    await setPref(page, "brave.tabs.scrollable_horizontal_tab_strip", true);
    await setPref(page, "brave.tabs.show_horizontal_tab_scroll_buttons", true);
    console.log("Preparing the horizontal tab fixture");
    context.setDefaultTimeout(15000);
    const worker = await tabWorker(context, 15000);
    console.log("Horizontal tab worker ready");
    for (let i = context.pages().length; i < 7; i++) await context.newPage();
    const diagnostics = await context.newPage();
    await diagnostics.bringToFront();
    const read = async () => stripGeometry(await nativeTree(diagnostics));
    console.log("Reading initial horizontal tab geometry");
    const before = await read();
    markMeasured();
    if (!before) return "inconclusive";
    const tabs = await query(worker);
    if (tabs.length !== 8 || tabs.some((t) => t.pinned || t.groupId !== -1)) return "inconclusive";
    const ids = [tabs[2].id, tabs[3].id];
    const group = await worker.evaluate((tabIds) => chrome.tabs.group({ tabIds }), ids);
    console.log("Reading grouped horizontal tab geometry");
    const grouped = await read();
    if (group < 0 || (await query(worker)).some((t) => ids.includes(t.id) !== (t.groupId === group))) return "inconclusive";
    await worker.evaluate((tabIds) => chrome.tabs.ungroup(tabIds), ids);
    console.log("Reading restored horizontal tab geometry");
    const after = await read();
    if ((await query(worker)).some((t) => t.groupId !== -1)) return "inconclusive";
    return stripOutcome(before, grouped, after);
  });
}
