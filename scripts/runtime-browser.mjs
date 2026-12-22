import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { PROBES } from "../src/lib/availability.js";
import { probePinnedTabs } from "./probes/pinned-tabs.mjs";
import { probeRecap, probeRecapLayout } from "./probes/recap.mjs";
import { probeWelcome } from "./probes/welcome.mjs";
import { probeShields } from "./probes/shields.mjs";
import { probeSiteList } from "./probes/site-list.mjs";

const probes = {
  "pinned-tabs": probePinnedTabs,
  "recap-menu": probeRecap,
  "recap-layout": probeRecapLayout,
  welcome: probeWelcome,
  shields: probeShields,
  "site-list": probeSiteList,
};

async function openBrowser(folder, options) {
  const env = {
    PATH: "/usr/bin:/bin", HOME: folder, TMPDIR: folder, LANG: "en_US.UTF-8",
    XDG_CONFIG_HOME: folder, XDG_CACHE_HOME: folder,
  };
  for (const key of ["DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key];
  const context = await chromium.launchPersistentContext(join(folder, "profile"), {
    executablePath: options.executable, headless: options.headless ?? false,
    env, locale: "en-US", viewport: { width: 1280, height: 800 }, timeout: 30_000,
    args: [
      "--no-first-run", "--no-default-browser-check", "--lang=en-US", "--disable-sync",
      "--disable-background-networking", "--disable-component-update", "--disable-domain-reliability",
      "--disable-breakpad", "--use-mock-keychain", "--password-store=basic", "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  try {
    await context.route(/^https?:\/\//, (route) => route.abort());
    context.setDefaultTimeout(6000);
    const page = await context.newPage();
    await page.goto("chrome://version/");
    const text = await page.locator("body").innerText();
    const version = /\bBrave\s+(\d+\.\d+\.\d+)\s+Chromium:.*?\bnightly\b/i.exec(text);
    if (!version || "v" + version[1] !== options.version) throw new Error("Running Brave Nightly version mismatch. " + text.split("\n").find((line) => line.includes("Chromium:"))?.slice(0, 90));
    await page.close();
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function flagPage(context, id) {
  const page = await context.newPage();
  await page.goto("chrome://flags/#" + id, { waitUntil: "domcontentloaded" });
  const control = page.locator(`flags-experiment#${id} select[data-internal-name="${id}"]`);
  await control.waitFor({ state: "visible" });
  if (!await control.isEnabled()) throw new Error("Flag control unavailable.");
  return { page, control };
}

async function runGroup(options, specs, field, selection) {
  const dir = await mkdtemp(join(options.tempRoot ?? tmpdir(), "nightly-check-"));
  let context;
  const results = {};
  try {
    context = await openBrowser(dir, options);
    if (selection) {
      // Set one real brave://flags control, then confirm it persisted across
      // a full process restart. No developer feature overrides are used.
      const flag = specs[0].flagId;
      const { control } = await flagPage(context, flag);
      if (!/^Default\b/.test(await control.inputValue())) throw new Error("Non-default clean profile.");
      await control.selectOption({ label: selection });
      await context.close();
      context = await openBrowser(dir, options);
      const reopened = await flagPage(context, flag);
      if (await reopened.control.inputValue() !== selection) throw new Error("Flag selection was not retained.");
      await reopened.page.close();
    }
    for (const spec of specs) {
      const observation = await probes[spec.id](context);
      console.log(field, spec.id, observation.state, observation.detail);
      results[spec.id] = observation;
    }
  } catch (error) {
    // Generated diagnostics never include user pages, DOM dumps, environment
    // variables or profiles. A broken observation cannot mean "absent".
    console.warn(field, specs[0].id, "Browser check failed:", String(error.message).split("\n")[0].slice(0, 160));
  } finally {
    await context?.close().catch(() => {});
    await rm(dir, { force: true, recursive: true });
  }
  return results;
}

export async function runProbes(options) {
  const defaults = await runGroup(options, PROBES, "default", null);
  const on = {}, off = {};
  const flags = new Set(PROBES.map((spec) => spec.flagId).filter(Boolean));
  for (const flag of flags) {
    const specs = PROBES.filter((spec) => spec.flagId === flag);
    Object.assign(on, await runGroup(options, specs, "enabled", "Enabled"));
    Object.assign(off, await runGroup(options, specs, "disabled", "Disabled"));
  }
  return PROBES.map(({ id, flagId }) => ({
    id, flag_id: flagId ?? null,
    baseline: defaults[id]?.state ?? "inconclusive",
    enabled: defaults[id]?.enabled ?? null,
    positive: flagId ? on[id]?.state ?? "inconclusive" : null,
    negative: flagId ? off[id]?.state ?? "inconclusive" : null,
  }));
}
