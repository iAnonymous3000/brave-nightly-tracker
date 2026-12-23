// Only for the disposable AVD. Android's native accessibility tree exposes
// a single Web View, so use the browser's page controls for internal pages.
import { checkLeoAttachments } from "../probes/leo.mjs";
import { aliasLayout, leoPdf, recentSearch } from "./extra-probes.mjs";
import { drawerLogo, webStore } from "./extension-probes.mjs";
import { chromium } from "@playwright/test";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { networkInterfaces } from "node:os";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const pkg = "com.brave.browser_nightly";
const emulator = (...args) => execFileSync("adb", ["-s", "emulator-5554", "shell", ...args],
  { encoding: "utf8", timeout: 12000 }).trim();
const recap = "brave-recap", extensions = "brave-android-extensions";
const aliases = "brave-email-aliases";
const modes = { baseline: "Default", positive: "Enabled", negative: "Disabled" };
const directory = process.argv[2];
if (process.env.TRACKER_AVD !== "tracker35" || process.getuid() === 0
  || Object.keys(networkInterfaces()).join() !== "lo" || emulator("getprop", "ro.boot.qemu") !== "1") {
  throw new Error("Android checks require the isolated emulator.");
}
const { selected, version, trialShredOnly } = JSON.parse(await readFile(join(directory, "asset.json"), "utf8"));
const results = [];
const checks = new Map();
for (const id of selected) {
  const flag_id = id.startsWith("android-extension-") ? extensions : id === "android-recap" ? recap
    : id === "android-alias-layout" ? aliases : null;
  if (!flag_id && !["android-sync-flag", "android-leo-files", "android-leo-pdf", "android-pwa-shortcut",
    "android-recent-search"].includes(id)) continue;
  const state = flag_id ? "inconclusive" : null;
  const item = { id, flag_id, baseline: "inconclusive", positive: state, negative: state, enabled: null };
  results.push(item);
  checks.set(id, item);
}

let browser, page;
async function attach() {
  const endpoint = "http://127.0.0.1:9222";
  let error;
  for (let i = 0; i < 7; i++) {
    try {
      const device = await (await fetch(endpoint + "/json/version", { signal: AbortSignal.timeout(2000) })).json();
      if (device["Android-Package"] !== pkg) throw new Error("Missing Android package identity");
      browser = await chromium.connectOverCDP(endpoint, { noDefaults: true, timeout: 6000 });
      const pages = browser.contexts().flatMap((context) => context.pages());
      page = pages.find((tab) => /^(?:brave|chrome):\/\/flags\//.test(tab.url())) ?? (pages.length === 1 ? pages[0] : null);
      if (!page) throw new Error("No unique browser tab");
      page.setDefaultTimeout(5500);
      await page.bringToFront();
      console.log("Attached to Nightly WebUI", version);
      return;
    } catch (e) {
      error = e;
      await browser?.close().catch(() => {});
      await wait(900);
    }
  }
  throw error;
}

async function flag(id, expected) {
  // A disabled internal page commits its error document asynchronously.
  // Retry only that specific navigation race, never the assertion itself.
  for (let attempt = 0; ; attempt++) {
    try {
      await page.goto("chrome://flags/#" + id, { waitUntil: "domcontentloaded" });
      break;
    } catch (error) {
      if (attempt === 2 || !error.message.includes("chrome-error://chromewebdata/")) throw error;
      await wait(650);
    }
  }
  const target = page.locator(`flags-experiment#${id} select[data-internal-name="${id}"]`);
  await target.waitFor();
  let value = await target.inputValue();
  if (expected !== "Default" && value !== expected) {
    await page.reload({ waitUntil: "domcontentloaded" });
    await target.waitFor();
    value = await target.inputValue();
  }
  if (!await target.isEnabled() || (expected === "Default" ? !/^Default\b/.test(value) : expected !== value)) {
    throw new Error("Unexpected " + id + " selection " + value);
  }
  console.log("Verified Android flag", id, value);
  return target;
}

async function switchFlag(id, from, to) {
  const control = await flag(id, from);
  const choice = await control.locator("option").evaluateAll((options, label) => options.find((o) =>
    label === "Default" ? /^Default\b/.test(o.label) : o.label === label)?.value, to);
  if (!choice) throw new Error("Missing choice for " + id);
  await control.selectOption({ value: choice });
  if (await control.inputValue() !== choice) throw new Error("Selection failed");
  const pid = emulator("pidof", pkg);
  if (!/^\d+$/.test(pid)) throw new Error("Ambiguous Android browser process");
  // Android defers preference writes. Ask Nightly to flush them and
  // relaunch via its own UI. Never force-stop the app during a write.
  const restart = page.locator("#experiment-restart-button:visible");
  await restart.waitFor();
  if (!/^(Relaunch|Restart)$/i.test((await restart.innerText()).trim())) throw new Error("Missing relaunch action");
  console.log("Requesting browser relaunch for", id, choice);
  await restart.click({ noWaitAfter: true }).catch((error) => {
    if (!/closed|disconnect/i.test(error.message)) throw error;
  });
  let next = pid;
  for (let attempt = 0; attempt < 18; attempt++) {
    await wait(750);
    try { next = emulator("pidof", pkg); } catch { continue; }
    if (next !== pid && /^\d+$/.test(next)) break;
  }
  if (next === pid || !/^\d+$/.test(next)) throw new Error("Browser did not restart");
  await browser.close().catch(() => {});
  await wait(2700);
  await attach();
  await flag(id, to);
}

function record(id, arm, value) {
  const item = checks.get(id);
  if (!item) return;
  item[arm] = value;
  console.log("WebUI", id, arm, value);
}

async function observe(id, arm) {
  if (id === aliases) {
    record("android-alias-layout", arm, await aliasLayout(page));
    return;
  }
  if (id === extensions && checks.has("android-extension-menu")) {
    const output = execFileSync("/usr/bin/python3", ["-B", join(import.meta.dirname, "probe.py"), "--menu"],
      { timeout: 40000, encoding: "utf8" });
    console.log("Internal menu", output.split("\n").find((line) => line.startsWith("menu "))?.slice(0, 360));
    const status = /^MENU (present|absent|inconclusive)$/m.exec(output)?.[1];
    record("android-extension-menu", arm, status || "inconclusive");
  }
  const url = id === extensions ? "chrome://extensions/" : "chrome://recap/";
  const targets = results.filter((item) => item.flag_id === id && item.id !== "android-extension-menu"
    && !item.id.startsWith("android-extension-store-"));
  if (!targets.length) return;
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
  } catch (error) {
    if (!error.message.includes("net::ERR_INVALID_URL at " + url)) throw error;
    await page.waitForURL("chrome-error://chromewebdata/", { waitUntil: "domcontentloaded", timeout: 2500 }).catch(() => {});
    for (const item of targets) record(item.id, arm, "absent");
    return;
  }
  if (page.url() !== url) throw new Error("Unexpected WebUI destination");
  if (id === recap) {
    await page.locator(".recap-card .slide h2").filter({
      hasText: /^(Nothing to recap yet|Your Brave Shields recap is here!)$/,
    }).waitFor();
    record("android-recap", arm, "present");
    return;
  }
  console.log("Extensions page", (await page.locator("body").ariaSnapshot()).slice(0, 440));
  const heading = page.getByRole("heading", { name: "Extensions", exact: true });
  await heading.waitFor();
  const list = page.locator("extensions-item-list");
  await list.waitFor();
  if (checks.has("android-extension-logo")) {
    try {
      if (await drawerLogo(page)) record("android-extension-logo", arm, "present");
    } catch (error) {
      diagnostic(error);
    } finally {
      await page.reload({ waitUntil: "domcontentloaded" });
      await list.waitFor();
      await heading.waitFor();
    }
  }
  const box = await list.evaluate((element) => {
    const root = document.documentElement;
    const { left, right } = element.getBoundingClientRect();
    return {
      width: innerWidth, left, right, height: innerHeight, overflow: Math.max(root.scrollWidth - root.clientWidth,
        document.body.scrollWidth - document.body.clientWidth, element.scrollWidth - element.clientWidth),
      background: getComputedStyle(root).backgroundColor,
    };
  });
  console.log("Extensions metrics", box);
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(box.background)?.slice(1).map(Number);
  if (rgb && Math.max(...rgb) - Math.min(...rgb) <= 24) record("android-extension-background", arm, "present");
  if (box.width < 320 || box.width >= 480) return;
  if (box.overflow <= 1 && box.left >= -1 && box.right <= box.width + 1) record("android-extension-viewport", arm, "present");
  const title = await heading.boundingBox();
  const toggle = page.locator("extensions-toolbar cr-toggle#devMode");
  await toggle.waitFor();
  const rect = await toggle.boundingBox();
  console.log("Extensions toolbar", title, rect);
  if (title && rect && rect.y >= title.y + title.height - 1 && rect.x >= 0 && rect.x + rect.width <= box.width
    && rect.y + rect.height <= box.height && await toggle.isEnabled()
    && await page.getByText("Developer mode", { exact: true }).isVisible()) {
    record("android-extension-toolbar", arm, "present");
  }
}

async function exercise(id, arm) {
  await observe(id, arm).catch(diagnostic);
  if (id === extensions && (checks.has("android-extension-store-labels") || checks.has("android-extension-store-ua"))) {
    const verdict = await webStore(page).catch(diagnostic);
    if (verdict?.labels) record("android-extension-store-labels", arm, verdict.labels);
    if (verdict?.ua) record("android-extension-store-ua", arm, verdict.ua);
  }
}

const diagnostic = (error) => console.warn("Android WebUI incomplete:", String(error.message).split("\n")[0].slice(0, 200));
if (trialShredOnly === true || process.argv[3] === "--shred-recreate") {
  if (trialShredOnly !== true || process.argv[3] !== "--shred-recreate") throw new Error("Shred trial mode mismatch");
  await attach();
  try {
    const url = "https://shred-fixture.invalid/";
    await page.route(/^https?:/, (route) => route.request().url() === url
      ? route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Disposable Shred fixture</title><p>Test</p>" })
      : route.abort());
    await page.goto(url);
    const other = page.context().pages().filter((tab) => tab !== page);
    if (page.url() !== url || await page.title() !== "Disposable Shred fixture"
      || other.length !== 1 || !/^(?:brave|chrome):\/\/version\/?$/.test(other[0].url())) {
      throw new Error("Expected only the isolated Shred tab and the version control tab");
    }
    const { stdout } = await promisify(execFile)("/usr/bin/python3",
      ["-u", "-B", join(import.meta.dirname, "shred_journey.py")], { timeout: 65000, encoding: "utf8" });
    console.log("Shred fixture", stdout.slice(-4200));
    if (!/^SHRED observed$/m.test(stdout)) throw new Error("Incomplete Shred observation");
    await writeFile(join(directory, "shred.observed"), "SHRED observed\n", { flag: "wx", mode: 0o600 });
  } catch (error) {
    console.warn("Shred fixture incomplete", error.stdout?.slice(-4200), error.stderr?.slice(-460));
    diagnostic(error);
    process.exitCode = 1;
  } finally {
    await browser.close().catch(() => {});
  }
  process.exit(process.exitCode ?? 0);
}
try {
  await attach();
  if (checks.has("android-sync-flag")) {
    try {
      await flag("brave-android-sync-passwords-in-profile-store", "Default");
      record("android-sync-flag", "baseline", "present");
    } catch (error) {
      diagnostic(error);
    }
  }
  for (const id of ["android-leo-pdf", "android-leo-files"]) {
    if (!checks.has(id)) continue;
    try {
      await page.goto("chrome://leo-ai/", { waitUntil: "domcontentloaded" });
      const input = page.getByTestId("leo-input");
      await input.waitFor({ state: "visible" });
      if (page.url() !== "chrome://leo-ai/" || !await input.isEditable() || await input.innerText()) {
        throw new Error("No empty Leo composer");
      }
      const state = id === "android-leo-pdf" ? await leoPdf(page, input)
        : (await checkLeoAttachments(page, input)).state;
      record(id, "baseline", state);
    } catch (error) {
      diagnostic(error);
    }
  }
  const groups = [recap, extensions, aliases].filter((id) => results.some((item) => item.flag_id === id));
  for (const id of groups) {
    try {
      await flag(id, "Default");
      await exercise(id, "baseline");
    } catch (error) {
      diagnostic(error);
    }
  }
  for (const id of groups) {
    let previous = "Default";
    for (const [arm, choice] of Object.entries(modes)) {
      if (arm === "baseline") continue;
      await switchFlag(id, previous, choice);
      previous = choice;
      await exercise(id, arm);
    }
    if (id !== groups.at(-1) || checks.has("android-recent-search")) await switchFlag(id, previous, "Default");
  }
  if (checks.has("android-pwa-shortcut")) {
    try {
      const url = "https://tracker.invalid/";
      // Supply an icon and manifest locally. Leave Playwright's event loop
      // free to answer installability requests during native UI inspection.
      await page.route(url, (route) => route.fulfill({
        contentType: "text/html", body: `<!doctype html><title>Offline install fixture</title>
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <p>Offline install test</p><script>
            const icon = document.createElement("canvas");
            icon.width = icon.height = 512;
            icon.getContext("2d").fillRect(0, 0, 512, 512);
            const src = icon.toDataURL("image/png");
            const manifest = {name: "Offline install fixture", short_name: "Fixture",
              start_url: location.href, display: "standalone", icons: [{src, sizes:"512x512", type:"image/png"}]};
            for (const [rel, href] of [["icon",src],["manifest","data:application/manifest+json,"+encodeURIComponent(JSON.stringify(manifest))]]) {
              const link = document.createElement("link");
              link.rel = rel;
              link.href = href;
              document.head.append(link);
            }
          </script>`,
      }));
      await page.goto(url);
      if (page.url() !== url || await page.title() !== "Offline install fixture") throw new Error("No local install fixture");
      const { stdout: output } = await promisify(execFile)("/usr/bin/python3", ["-B", join(import.meta.dirname, "probe.py"), "--install-sheet"],
        { timeout: 65000, encoding: "utf8" });
      console.log("Install fixture", output.slice(-3600));
      if (/^INSTALL present$/m.test(output)) record("android-pwa-shortcut", "baseline", "present");
    } catch (error) {
      diagnostic(error);
    }
  }
  // Last so the changed default search engine cannot affect other tests.
  if (checks.has("android-recent-search")) {
    // The package may have multiple processes. Track this exact tab and
    // its live CDP connection through the selection instead of comparing
    // whole pidof outputs before and after additional processes start.
    const state = await recentSearch(page, async () => {
      const { stdout } = await promisify(execFile)("/usr/bin/python3",
        ["-B", join(import.meta.dirname, "probe.py"), "--recent-search"], { timeout: 80000, encoding: "utf8" });
      console.log("Search fixture", stdout.slice(-4800));
      return /^SEARCH submitted$/m.test(stdout);
    });
    record("android-recent-search", "baseline", state);
  }
} catch (error) {
  diagnostic(error);
} finally {
  await browser?.close().catch(() => {});
  await writeFile(join(directory, "web.json"), JSON.stringify({ results }), { flag: "wx" });
}
