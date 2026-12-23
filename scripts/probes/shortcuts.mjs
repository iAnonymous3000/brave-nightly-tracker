/* global chrome */
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { assertProbeDisplay, cycleTwice, sendProbeKeys } from "./tabs/xvfb.mjs";

const ORIGIN = "http://127.0.0.1:43179";
const COPY_TITLE = "NightlyTrackerCopyFixture";

export function hostedRunner() {
  return process.platform === "linux" && process.env.GITHUB_ACTIONS === "true"
    && process.env.RUNNER_ENVIRONMENT === "github-hosted" && process.env.TRACKER_TAB_XVFB === "1";
}

// Only use synthetic pages. The loopback origin allows the clipboard API in
// a secure context without contacting a server or injecting a sanitizer rule.
export async function fixture(context, pages, title) {
  const page = await context.newPage();
  pages.push(page);
  await page.route(ORIGIN + "/**", (route) => route.request().url() === ORIGIN + "/" + title
    ? route.fulfill({ contentType: "text/html", body: "<title>" + title + "</title><p>Test page</p>" })
    : route.abort());
  await page.goto(ORIGIN + "/" + title);
  await page.bringToFront();
  await page.waitForFunction(() => !document.hidden);
  // Native X11 titles can lag behind the renderer after a tab switch.
  await delay(250);
  await assertProbeDisplay(page, title);
  return page;
}

export async function mruPreference(page, value = null) {
  if (page.url() !== "chrome://settings/appearance") throw new Error();
  const result = await page.evaluate((next) => new Promise((resolve) => {
    const key = "browser.ctrl_tab_mru";
    setTimeout(() => resolve(null), 5000);
    const read = () => chrome.settingsPrivate.getPref(key, (pref) => resolve(pref?.key === key ? pref.value : null));
    if (next === null) read();
    else chrome.settingsPrivate.setPref(key, next, "", (saved) => saved ? read() : resolve(null));
  }), value);
  if (typeof result !== "boolean" || (value !== null && value !== result)) throw new Error();
  return result;
}

// Mirrors #42684's interactive test. Detect an actual preview of B between
// C and A. Testing only the last tab would also pass a no-op keyboard path.
export async function tabCycleMru(context) {
  if (!hostedRunner()) return { state: "inconclusive", detail: "Private hosted Xvfb required." };
  let step = "verify the private display", settings, enabled;
  const pages = [];
  try {
    settings = await fixture(context, pages, "NightlyTrackerCycleSettings");
    step = "read and enable the Ctrl+Tab most-recently-used preference";
    await settings.goto("chrome://settings/appearance", { waitUntil: "domcontentloaded" });
    enabled = await mruPreference(settings);
    if (!enabled) await mruPreference(settings, true);

    step = "activate fixture A on the private display";
    const a = await fixture(context, pages, "NightlyTrackerCycleA");
    step = "activate fixture B on the private display";
    const b = await fixture(context, pages, "NightlyTrackerCycleB");
    step = "activate fixture C on the private display";
    const c = await fixture(context, pages, "NightlyTrackerCycleC");
    // Check the actual foreground window at each step. Visibility events on
    // backgrounded Playwright pages alone cannot establish the active tab.
    async function confirmTab(page, letter) {
      await page.waitForFunction(() => !document.hidden, null, { polling: 50, timeout: 2500 });
      await delay(250);
      await assertProbeDisplay(page, "NightlyTrackerCycle" + letter);
    }
    step = "start Ctrl+Tab from C";
    await cycleTwice(c, "NightlyTrackerCycleC", async () => {
      step = "confirm B during the first Ctrl+Tab preview";
      await confirmTab(b, "B");
    }, async () => {
      step = "confirm A during the second Ctrl+Tab preview";
      await confirmTab(a, "A");
    });
    step = "confirm A after releasing Ctrl";
    await confirmTab(a, "A");
    step = "return directly to C in the next Ctrl+Tab session";
    await sendProbeKeys(a, "NightlyTrackerCycleA", "ctrl+Tab");
    await confirmTab(c, "C");
    step = "restore the original Ctrl+Tab preference";
    if (!enabled) await mruPreference(settings, false);
    return {
      state: "present", enabled,
      detail: "With most-recently-used order enabled, Ctrl+Tab passed through B to A. The next Ctrl+Tab returned to C.",
    };
  } catch {
    if (enabled === false) await mruPreference(settings, false).catch(() => {});
    return { state: "inconclusive", detail: `Could not ${step}.` };
  } finally {
    for (const page of pages.reverse()) await page.close().catch(() => {});
  }
}

// Require the literal native menu command. Pressing Ctrl+C, using an assumed
// menu index, or choosing ordinary Copy would not exercise the fix in #42799.
export function cleanLinkTarget(tsv) {
  const words = tsv.split("\n").map((line) => line.split("\t")).filter((row) => row[0] === "5");
  const targets = [];
  for (let i = 0; i <= words.length - 3; i++) {
    const group = words.slice(i, i + 3);
    if (group.map((word) => word[11]?.trim().toLowerCase()).join(" ") !== "copy clean link") continue;
    const [copy, clean, link] = group.map((row) => row.slice(6, 10).map(Number));
    if (![copy, clean, link].every(([x, y, w, h]) => [x, y, w, h].every(Number.isSafeInteger)
      && x > 0 && y > 0 && w > 0 && h > 0 && Math.abs(y - clean[1]) <= clean[3] / 2)
      || !(copy[0] < clean[0] && clean[0] < link[0]) || link[0] - copy[0] > 400) continue;
    // import scales the private Xvfb image by 300% for OCR.
    targets.push([Math.floor((clean[0] + clean[2] / 2) / 3), Math.floor((clean[1] + clean[3] / 2) / 3)]);
  }
  return targets.length === 1 ? targets[0] : null;
}

function chooseCleanLink() {
  const options = {
    timeout: 6000, maxBuffer: 8 * 1024 * 1024, stdio: ["pipe", "pipe", "ignore"],
    env: { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY, OMP_THREAD_LIMIT: "1" },
  };
  const image = execFileSync("/usr/bin/import", ["-window", "root", "-resize", "300%", "-depth", "8", "png:-"], options);
  const words = execFileSync("/usr/bin/tesseract", ["stdin", "stdout", "-l", "eng", "--psm", "11", "tsv"],
    { ...options, input: image, encoding: "utf8" });
  const target = cleanLinkTarget(words);
  if (!target) throw new Error();
  execFileSync("/usr/bin/xdotool", ["mousemove", ...target.map(String), "click", "1"], options);
}

export async function copyCleanSelection(context) {
  if (!hostedRunner()) return { state: "inconclusive", detail: "Private hosted Xvfb required." };
  let step = "verify the private display", granted = false;
  const pages = [];
  try {
    const page = await fixture(context, pages, COPY_TITLE);
    step = "establish a synthetic clipboard value on private Xvfb";
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: ORIGIN });
    granted = true;
    await page.locator("p").click();
    await assertProbeDisplay(page, COPY_TITLE);
    const seed = ORIGIN + "/selected";
    if (!await page.evaluate(async (value) => {
      await navigator.clipboard.writeText(value);
      return await navigator.clipboard.readText() === value;
    }, seed)) throw new Error();
    // The edited selection, prior clipboard and committed URL are all distinct.
    step = "locate Copy clean link in the omnibox menu";
    await sendProbeKeys(page, COPY_TITLE, "ctrl+l", "ctrl+v", "End", "x", "ctrl+a", "shift+F10");
    await delay(350);
    chooseCleanLink();
    step = "verify that the selected URL replaced the clipboard";
    await page.locator("p").click();
    await assertProbeDisplay(page, COPY_TITLE);
    if (page.url() !== ORIGIN + "/" + COPY_TITLE
      || !await page.evaluate(async (value) => await navigator.clipboard.readText() === value, seed + "x")) throw new Error();
    return { state: "present", detail: "Omnibox Copy clean link copied the edited selection. The committed URL was different." };
  } catch {
    return { state: "inconclusive", detail: `Could not ${step}.` };
  } finally {
    if (granted) await context.clearPermissions().catch(() => {});
    for (const page of pages) await page.close().catch(() => {});
  }
}
