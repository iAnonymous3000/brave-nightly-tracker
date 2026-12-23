import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fixture, hostedRunner, mruPreference } from "./shortcuts.mjs";
import { assertProbeDisplay, cycleTwice } from "./tabs/xvfb.mjs";

const title = (letter) => "NightlyTrackerCycle" + letter;

async function confirm(page, letter) {
  await page.waitForFunction(() => !document.hidden, null, { polling: 50, timeout: 2500 });
  await delay(250);
  await assertProbeDisplay(page, title(letter));
}

async function secondWindow(context, pages) {
  const session = await context.browser().newBrowserCDPSession();
  try {
    const [page] = await Promise.all([
      context.waitForEvent("page"),
      session.send("Target.createTarget", { url: "about:blank", newWindow: true }),
    ]);
    pages.push(page);
    await page.setContent("<title>" + title("D") + "</title><p>Second window</p>");
    await confirm(page, "D");
    return page;
  } finally {
    await session.detach();
  }
}

async function pressMouse(b) {
  await b.evaluate(() => document.addEventListener("mousedown", (event) => {
    window.fixturePress = event.isTrusted && event.ctrlKey && event.button === 0;
  }, { once: true }));
  // CDP mouse events need not pass through the native tab controller. Use
  // the private Xvfb window's blank content area and verify the actual event.
  await assertProbeDisplay(b, title("B"));
  execFileSync("/usr/bin/xdotool", ["getwindowfocus", "mousemove", "--window", "%1", "280", "320", "click", "1"], {
    env: { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY }, timeout: 3000, stdio: "ignore",
  });
  await b.waitForFunction(() => window.fixturePress === true, null, { timeout: 2500 });
}

// #42639's controller ends a cycle upon a mouse press or window deactivation.
// With Ctrl held throughout, a fresh cycle goes back to C from the preview B.
// The same two Tab presses without an interruption must land on A.
export async function tabCycleReset(context) {
  if (!hostedRunner()) return { state: "inconclusive", detail: "Private hosted Xvfb required." };
  let step = "enable recent-order cycling", settings, enabled;
  const pages = [];
  try {
    settings = await fixture(context, pages, title("Settings"));
    await settings.goto("chrome://settings/appearance", { waitUntil: "domcontentloaded" });
    enabled = await mruPreference(settings);
    if (!enabled) await mruPreference(settings, true);
    step = "prepare the three tabs and a second window";
    const a = await fixture(context, pages, title("A"));
    const b = await fixture(context, pages, title("B"));
    const c = await fixture(context, pages, title("C"));
    const d = await secondWindow(context, pages);
    await c.bringToFront();
    await confirm(c, "C");
    for (const trigger of ["mouse press", "window change", "no interruption"]) {
      step = "start the preview before " + trigger;
      await cycleTwice(c, title("C"), async () => {
        await confirm(b, "B");
        step = "verify the preview with " + trigger;
        if (trigger === "mouse press") await pressMouse(b);
        if (trigger === "window change") {
          await d.bringToFront();
          await confirm(d, "D");
          await b.bringToFront();
        }
        await confirm(b, "B");
      }, async () => {
        step = "verify tab order after " + trigger;
        if (trigger === "no interruption") await confirm(a, "A");
        else await confirm(c, "C");
      });
    }
    step = "restore the original tab preference";
    if (!enabled) await mruPreference(settings, false);
    return {
      state: "present", enabled,
      detail: "Ctrl+Tab returned from B to C after a mouse press or window change. With no interruption it continued to A.",
    };
  } catch {
    if (enabled === false) await mruPreference(settings, false).catch(() => {});
    return { state: "inconclusive", detail: "Could not " + step + "." };
  } finally {
    for (const page of pages.reverse()) await page.close().catch(() => {});
  }
}
