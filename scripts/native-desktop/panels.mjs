/* global chrome */
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { tabWorker } from "../probes/tab-actions.mjs";
import { assertProbeDisplay } from "../probes/tabs/xvfb.mjs";

const hostTitle = "NightlyTrackerPanelHost";
const buttonTitle = "NightlyTrackerSettingsPanel";
const settingsURL = "chrome://settings/";
const flag = "sidebar-web-panel";
const run = promisify(execFile);

// Match SidebarService::SerializeItem. Write only before first launch, into
// an entirely new profile, never an existing Preferences file.
export async function seedSettingsPanel(profile) {
  if (basename(profile) !== "Default" || basename(dirname(profile)) !== "profile"
    || !/^nightly-journey-[a-zA-Z0-9]{6}$/.test(basename(dirname(dirname(profile))))) {
    throw new Error("Expected a disposable profile.");
  }
  await mkdir(dirname(profile), { mode: 0o700 });
  await mkdir(profile, { mode: 0o700 });
  const item = {
    type: 1, built_in_item_type: 0, url: settingsURL, title: buttonTitle,
    open_in_panel: true, use_mobile_user_agent: false,
  };
  const prefs = { brave: { sidebar: { sidebar_items: [item] } } };
  await writeFile(join(profile, "Preferences"), JSON.stringify(prefs), { flag: "wx", mode: 0o600 });
}

// Linux may omit offset_container_id for an immediate parent. Reconstruct
// only the shortcut's branch, so a repeated ID in a separate embedded tree
// cannot select a coordinate. An explicit offset must name an ancestor.
function panelBranch(tree) {
  const lines = tree.split("\n");
  const hits = lines.filter((line) => line.includes("class_name=SidebarItemView ")
    && line.includes(" name=" + buttonTitle + " "));
  if (hits.length !== 1) return [];
  const branch = [];
  let depth = Infinity;
  for (let i = lines.indexOf(hits[0]); i >= 0; i--) {
    const line = lines[i].trim();
    const indent = line.match(/^\+*/)[0].length;
    if (!line || indent >= depth) continue;
    const id = line.match(/\bid=(-?\d+)\b/)?.[1];
    const box = line.match(/\((-?\d+),\s*(-?\d+)\)-\((\d+),\s*(\d+)\)/);
    const [, x, y, width, height] = (box || []).map(Number);
    branch.push({ line, id, x, y, width, height, indent, parent: line.match(/\boffset_container_id=(-?\d+)\b/)?.[1] });
    depth = indent;
    if (depth === 0 || branch.length >= 20) break;
  }
  return branch;
}

export function panelDiagnostic(tree) {
  return panelBranch(tree).map(({ line, id, x, y, width, height, indent, parent }) => ({
    id, parent, indent, x, y, width, height,
    tags: ["window", "button", "SidebarContainerView", "BraveBrowserRootView", "FOCUSABLE",
      "INVISIBLE", "action=press", "restriction=disabled"].filter((key) => line.includes(key)),
    host: line.includes(" name=" + hostTitle + " "),
  }));
}

export function panelPoint(tree) {
  const branch = panelBranch(tree);
  const [button] = branch;
  if (!button || !/\bbutton\b/.test(button.line) || !button.line.includes(" FOCUSABLE ") || !button.line.includes(" action=press")
    || /restriction=disabled/.test(button.line) || button.width > 80 || button.height > 80) return null;
  const selectedHost = tree.split("\n").filter((line) => line.includes("class_name=BraveTab ")
    && line.includes(" name=" + hostTitle + " ") && line.includes("selected=true")).length === 1;
  let x = Math.floor(button.width / 2), y = Math.floor(button.height / 2);
  let sidebar = false;
  for (let i = 0; i < branch.length;) {
    const node = branch[i];
    if (!Number.isSafeInteger(node.width) || node.line.includes("INVISIBLE")
      || x < 0 || y < 0 || x >= node.width || y >= node.height) return null;
    if (node.line.includes("class_name=SidebarContainerView ")) sidebar = true;
    if (i === branch.length - 1) {
      const root = node.line.includes(" window ") || node.line.includes("class_name=BraveBrowserRootView ");
      if (!sidebar || node.indent !== 0 || !root || !(node.line.includes(" name=" + hostTitle + " ") || selectedHost)) return null;
      return { x, y, width: node.width, height: node.height };
    }
    x += node.x;
    y += node.y;
    if (node.parent) {
      const matches = branch.filter((item) => item.id === node.parent);
      if (matches.length !== 1 || branch.indexOf(matches[0]) <= i) return null;
      i = branch.indexOf(matches[0]);
    } else {
      if (node.indent !== branch[i + 1].indent + 2) return null;
      i++;
    }
  }
  return null;
}

async function panelTarget(diagnostics) {
  await diagnostics.goto("chrome://accessibility/");
  const native = diagnostics.locator("input#native");
  if (!await native.isChecked() && await native.isEnabled()) await native.check();
  if (!await native.isChecked()) throw new Error("Native tree unavailable.");
  return async () => {
    const button = diagnostics.locator('button[id^="browser_"][id$="-showOrRefreshTree"]');
    const output = diagnostics.locator('pre[id^="browser_"][id$="-tree"]');
    const old = await output.count() ? await output.elementHandle() : null;
    try {
      await button.click();
      if (old) await diagnostics.waitForFunction((node) => !node.isConnected, old, { timeout: 2000 });
    } finally {
      await old?.dispose();
    }
    const tree = await output.innerText();
    const point = panelPoint(tree);
    if (!point) {
      console.warn("Native sidebar readiness", {
        branch: JSON.stringify(panelDiagnostic(tree)),
        host: tree.includes(" name=" + hostTitle + " "),
        shortcut: tree.includes(" name=" + buttonTitle + " "),
        container: tree.includes("class_name=SidebarContainerView "),
      });
    }
    return point;
  };
}

async function displayCommand(...args) {
  const result = await run("/usr/bin/xdotool", args, {
    env: { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY },
    timeout: 3000, maxBuffer: 2048,
  });
  return result.stdout.trim();
}

// assertProbeDisplay verifies the private Xvfb process, exact browser PID,
// unique test window and focus. No mouse operation runs outside that display.
async function clickPanel(host, readPoint) {
  await assertProbeDisplay(host, hostTitle);
  const windowId = await displayCommand("getwindowfocus");
  if (!/^[1-9]\d+$/.test(windowId)) throw new Error("Missing window.");
  let point, stable = false;
  for (const ms of [400, 450, 700]) {
    await delay(ms);
    const next = await readPoint();
    if (point && next && JSON.stringify(point) === JSON.stringify(next)) {
      stable = true;
      break;
    }
    point = next;
  }
  if (!stable) {
    console.warn("Sidebar control missing or moving");
    return false;
  }
  console.log("Confirmed sidebar button geometry", point);
  const geometry = await displayCommand("getwindowgeometry", "--shell", windowId);
  if (Number(geometry.match(/^WIDTH=(\d+)$/m)?.[1]) !== point.width
    || Number(geometry.match(/^HEIGHT=(\d+)$/m)?.[1]) !== point.height) {
    console.warn("Native and Xvfb window sizes differ", Number(geometry.match(/^WIDTH=(\d+)$/m)?.[1]),
      Number(geometry.match(/^HEIGHT=(\d+)$/m)?.[1]));
    return false;
  }
  await assertProbeDisplay(host, hostTitle);
  if (await displayCommand("getwindowfocus") !== windowId) return false;
  await displayCommand("mousemove", "--window", windowId, String(point.x), String(point.y));
  const pointer = await displayCommand("getmouselocation", "--shell");
  const localX = Number(pointer.match(/^X=(\d+)$/m)?.[1]) - Number(geometry.match(/^X=(-?\d+)$/m)?.[1]);
  const localY = Number(pointer.match(/^Y=(\d+)$/m)?.[1]) - Number(geometry.match(/^Y=(-?\d+)$/m)?.[1]);
  if (pointer.match(/^WINDOW=(\d+)$/m)?.[1] !== windowId || await displayCommand("getwindowfocus") !== windowId
    || localX !== point.x || localY !== point.y) {
    console.warn("Sidebar pointer is outside the identified test window");
    return false;
  }
  await displayCommand("click", "1");
  return true;
}

async function flags(context) {
  const page = await context.newPage();
  await page.goto("chrome://flags/#" + flag);
  return page.locator('flags-experiment#sidebar-web-panel select[data-internal-name="sidebar-web-panel"]');
}

const active = (worker) => worker.evaluate(async () => {
  const tabs = await chrome.tabs.query({ active: true });
  if (tabs.length !== 1) return null;
  return { id: tabs[0].id, window: tabs[0].windowId };
});

export function visibleAlongside(before, after, sourceVisible, panelVisible) {
  return Number.isInteger(before?.id) && before.id > 0 && Number.isInteger(before.window) && before.window > 0
    && before.id === after?.id && before.window === after.window && sourceVisible === true && panelVisible === true;
}

async function webPanel({ profile, session }) {
  if (process.platform !== "linux" || process.env.TRACKER_TAB_XVFB !== "1"
    || process.env.RUNNER_ENVIRONMENT !== "github-hosted") return "inconclusive";
  await seedSettingsPanel(profile);
  await session(async (context) => {
    const selector = await flags(context);
    await selector.selectOption({ label: "Enabled" });
    if (await selector.inputValue() !== "Enabled") throw new Error("Sidebar flag did not change.");
  });
  return session(async (context) => {
    const selector = await flags(context);
    if (await selector.inputValue() !== "Enabled") return "inconclusive";
    console.log("Confirmed Sidebar Web Panel flag after restart");
    const worker = await tabWorker(context);
    const readPoint = await panelTarget(selector.page());
    const host = await context.newPage();
    await host.setContent("<title>" + hostTitle + "</title><p>Local sidebar fixture</p>");
    await host.bringToFront();
    await delay(350);
    const before = await active(worker);
    if (!before || context.pages().some((page) => page.url() === settingsURL)) return "inconclusive";
    if (!await clickPanel(host, readPoint)) return "inconclusive";
    console.log("Activated the Web Panel shortcut on the private display");
    for (let i = 0; i < 40; i++) {
      const settings = context.pages().filter((page) => page.url() === settingsURL);
      if (settings.length === 1) {
        const [page] = settings;
        console.log("Confirmed Settings navigation in the new page");
        await page.getByRole("heading", { name: "Customize Brave", exact: true }).waitFor();
        await delay(450);
        if (host.url() !== "about:blank" || await host.title() !== hostTitle || page.url() !== settingsURL) return "unobserved";
        const shown = (target) => target.evaluate(() => document.visibilityState === "visible");
        return visibleAlongside(before, await active(worker), await shown(host), await shown(page)) ? "passed" : "unobserved";
      }
      await delay(150);
    }
    return "unobserved";
  });
}

export const panelProbes = { "sidebar-settings-panel": { journey: webPanel, fixture: "tabs" } };
