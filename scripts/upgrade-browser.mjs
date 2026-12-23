import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const appearance = "chrome://settings/appearance";
const key = "brave.tabs.middle_click_close_tab_enabled";

async function readControl(row) {
  await row.locator("cr-toggle").waitFor({ state: "visible" });
  const state = await row.evaluate((setting, name) => {
    const toggle = setting.shadowRoot?.querySelector("cr-toggle");
    if (!toggle?.getAttribute("aria-label")?.trim() || setting.disabled || toggle.disabled
      || setting.pref?.key !== name || setting.pref.value !== toggle.checked
      || setting.checked !== toggle.checked) return null;
    return toggle.checked;
  }, key);
  if (typeof state !== "boolean") throw new Error("The displayed switch and preference do not agree.");
  return state;
}

// This module uses only temporary profiles. The production runner additionally
// isolates the process in a network namespace and binds the signed-off builds.
async function session(home, asset, desired) {
  const env = {
    PATH: "/usr/bin:/bin", HOME: home, TMPDIR: home, LANG: "en_US.UTF-8",
    XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: home,
  };
  if (process.platform === "darwin") env.CFFIXED_USER_HOME = home;
  for (const key of ["DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key];
  const context = await chromium.launchPersistentContext(join(home, "profile"), {
    executablePath: asset.executable, env, locale: "en-US", headless: process.platform !== "linux", timeout: 25000,
    args: ["--no-first-run", "--no-default-browser-check", "--lang=en-US", "--disable-sync",
      "--disable-background-networking", "--disable-component-update", "--disable-domain-reliability",
      "--disable-breakpad", "--use-mock-keychain", "--password-store=basic", "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  try {
    context.setDefaultTimeout(8000);
    await context.route(/^https?:\/\//, (route) => route.abort());
    const page = await context.newPage();
    await page.goto("chrome://version/");
    const text = await page.locator("body").innerText();
    const version = /\bBrave\s+(\d+\.\d+\.\d+)\s+Chromium:.*?\bnightly\b/i.exec(text);
    if (!version || "v" + version[1] !== asset.version) throw new Error("Wrong running Nightly version.");
    await page.goto(appearance, { waitUntil: "domcontentloaded" });
    if (page.url() !== appearance) throw new Error("Wrong settings page.");
    const row = page.locator('settings-brave-appearance-tabs settings-toggle-button[pref-key="' + key + '"]');
    let value = await readControl(row);
    if (typeof desired === "boolean") {
      // Always make an explicit change, even if the old default differs.
      do {
        await row.locator("cr-toggle").click();
        const changed = await readControl(row);
        if (changed === value) throw new Error("Settings did not accept the selection.");
        value = changed;
      } while (value !== desired);
      await page.reload({ waitUntil: "domcontentloaded" });
      value = await readControl(row);
    }
    return value;
  } finally {
    await context.close();
  }
}

export async function observeUpgrade(root, previous, current, open = session) {
  const dir = await mkdtemp(join(root, "nightly-upgrade-"));
  try {
    const control = await mkdtemp(join(dir, "control-"));
    const profile = await mkdtemp(join(dir, "upgrade-"));
    const fresh = await open(control, current);
    if (typeof fresh !== "boolean") throw new Error("No current-version control.");
    const selected = await open(profile, previous, !fresh);
    if (selected !== !fresh) throw new Error("No non-default selection.");
    const restarted = await open(profile, previous);
    if (restarted !== selected) throw new Error("Selection lost after restarting the older build.");
    const upgraded = await open(profile, current);
    if (upgraded !== selected) throw new Error("Selection lost after upgrading.");
    return { fresh, selected, restarted, upgraded };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
