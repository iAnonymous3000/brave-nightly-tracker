import { platform } from "node:os";
import { assertProbeDisplay } from "./tabs/xvfb.mjs";

// Adapt URLSanitizerBrowserTest.JSApi (#42727). The upstream test supplies
// its own rules and origin permissions. Only the shipped policy counts here.
const control = "https://copy-control.invalid";
const candidate = "https://www.youtube.com";
const original = "hTtPs://Youtu.Be/B?si=oLb865I64uJlLRJX";
const clean = "https://youtu.be/B";
const unknown = (detail) => ({ state: "inconclusive", detail });

async function observeCopy(context, origin, title) {
  const page = await context.newPage();
  let served = false;
  const url = origin + "/url_sanitizer/js_api.html";
  try {
    await page.route("**/*", (route) => {
      const request = route.request();
      if (served || !request.isNavigationRequest() || request.url() !== url) return route.abort();
      served = true;
      return route.fulfill({
        contentType: "text/html",
        headers: { "Content-Security-Policy": "default-src 'none'" },
        body: "<!doctype html><title>" + title + "</title><button>Copy sample</button>",
      });
    });
    await page.goto(url, { waitUntil: "load" });
    if (!served || page.url() !== url) throw new Error("Missing local document");
    await page.bringToFront();
    await page.waitForTimeout(250);
    await assertProbeDisplay(page, title);
    // Grant the Web Clipboard API only in this disposable, isolated display.
    // No sanitizer feature override, permission list or component is supplied.
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await page.getByRole("button", { name: "Copy sample" }).click();
    await assertProbeDisplay(page, title);
    if (page.url() !== url) throw new Error("Unexpected navigation");
    return await page.evaluate(async ({ url, title, original, clean }) => {
      if (location.href !== url || !document.hasFocus() || !window.isSecureContext) return "unknown";
      // A failed write must not pass by returning the previous URL. Only
      // return a fixed outcome to the runner, never any clipboard text.
      await navigator.clipboard.writeText(title);
      if (await navigator.clipboard.readText() !== title) return "unknown";
      await navigator.clipboard.writeText(original);
      const value = await navigator.clipboard.readText();
      if (value === original) return "unchanged";
      return value === clean ? "clean" : "unknown";
    }, { url, title, original, clean });
  } finally {
    await page.close().catch(() => {});
  }
}

export async function probeJsCopy(context) {
  if (platform() !== "linux" || process.env.RUNNER_ENVIRONMENT !== "github-hosted"
    || process.env.GITHUB_ACTIONS !== "true" || process.env.TRACKER_TAB_XVFB !== "1"
    || process.env.GITHUB_REPOSITORY !== "iAnonymous3000/brave-nightly-tracker") {
    return unknown("Private hosted Xvfb required.");
  }
  try {
    const other = await observeCopy(context, control, "NightlyTrackerCopyControl");
    if (other !== "unchanged") return unknown("The unlisted origin did not preserve the original URL.");
    const result = await observeCopy(context, candidate, "NightlyTrackerCopyCandidate");
    if (result === "unchanged") return { state: "absent", detail: "Both origins copied the original URL unchanged." };
    if (result !== "clean") return unknown("The candidate clipboard result did not match the upstream expectation.");
    return { state: "present", detail: "The locally served YouTube page copied the clean URL. An unrelated origin preserved the original." };
  } catch {
    return unknown("Could not confirm foreground clipboard writes on both local fixtures.");
  } finally {
    await context.clearPermissions();
  }
}
