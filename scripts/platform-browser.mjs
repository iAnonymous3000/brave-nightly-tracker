import { assertionBinding } from "../src/lib/test-plan.js";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { platformPlan } from "../src/lib/platform-report.js";
import { probeFlagEntry, probeLabel, probeNamedSwitch } from "./probes/labels.mjs";
import { probePinnedTabs } from "./probes/pinned-tabs.mjs";
import { probeRecap, probeRecapLayout } from "./probes/recap.mjs";
import { probeShields } from "./probes/shields.mjs";
import { probeSiteList } from "./probes/site-list.mjs";
import { probeWelcome } from "./probes/welcome.mjs";

const probes = {
  "settings-label": probeLabel, "newtab-label": probeLabel, "leo-label": probeLabel, "flag-entry": probeFlagEntry,
  "appearance-switch": probeNamedSwitch, "content-switch": probeNamedSwitch, "get-started-switch": probeNamedSwitch,
  welcome: probeWelcome, shields: probeShields, "site-list": probeSiteList,
  "pinned-tabs": probePinnedTabs, "recap-menu": probeRecap, "recap-layout": probeRecapLayout,
};

export function browserEnvironment(dir, platform) {
  if (platform === "Windows") {
    return {
      SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot,
      PATH: join(process.env.SystemRoot, "System32"), TEMP: dir, TMP: dir, USERPROFILE: dir,
      APPDATA: join(dir, "Roaming"), LOCALAPPDATA: join(dir, "Local"),
    };
  }
  return { HOME: dir, CFFIXED_USER_HOME: dir, TMPDIR: dir, PATH: "/usr/bin:/bin", LANG: "en_US.UTF-8" };
}

async function verifyBrowser(context, asset, locale) {
  const page = await context.newPage();
  try {
    await page.goto("chrome://version/");
    const text = await page.locator("#version").innerText();
    const numbers = text.match(/\b\d+\.\d+\.\d+(?:\.\d+)?\b/g);
    if (page.url() !== "chrome://version/" || !/\bnightly\b/i.test(text)
      || numbers?.length !== 2 || "v" + numbers[0] !== asset.version || numbers[1] !== asset.chromium_version) {
      const versions = numbers?.slice(0, 2).map((n) => n.slice(0, 24)).join(" / ") || "missing";
      throw new Error("Unexpected version page. Versions " + versions + ", Nightly label " + /\bnightly\b/i.test(text));
    }
    // Playwright's locale changes navigator.language even when the browser
    // itself ignores --lang. Check the actual Settings document as well.
    await page.goto("chrome://settings/cookies");
    await page.locator("site-list#allow3pcExceptionsList:visible").waitFor();
    const languages = await page.evaluate(() => [document.documentElement.lang, window.loadTimeData?.data_?.language]);
    if (languages.some((language) => ![locale, locale.slice(0, 2)].includes(language))) {
      throw new Error("Settings did not render in the requested language.");
    }
  } finally {
    await page.close();
  }
}

async function start(dir, asset, executable, locale) {
  const context = await chromium.launchPersistentContext(join(dir, "profile"), {
    executablePath: executable, headless: true, chromiumSandbox: true, timeout: 30_000,
    env: browserEnvironment(dir, asset.platform), locale, viewport: { width: 1280, height: 800 },
    args: [
      "--lang=" + (locale === "fr-FR" ? "fr" : "en-US"), "--no-first-run", "--no-default-browser-check",
      "--disable-sync", "--disable-background-networking", "--disable-component-update",
      "--disable-domain-reliability", "--disable-breakpad", "--use-mock-keychain", "--password-store=basic",
      "--host-resolver-rules=MAP * ~NOTFOUND",
    ],
  });
  try {
    context.setDefaultTimeout(8000);
    await context.route(/^https?:\/\//, (route) => route.abort());
    await verifyBrowser(context, asset, locale);
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function flagControl(context, id) {
  const page = await context.newPage();
  await page.goto("chrome://flags/#" + id, { waitUntil: "domcontentloaded" });
  const control = page.locator('flags-experiment#' + id + ' select[data-internal-name="' + id + '"]');
  await control.waitFor();
  if (!await control.isEnabled()) throw new Error("Experiment unavailable.");
  return control;
}

async function runGroup(options, group, field, output) {
  const { asset, executable, directory } = options;
  const { locale, flagId } = group[0];
  const dir = await mkdtemp(join(directory, "profile-"));
  let context;
  try {
    if (locale === "fr-FR") {
      await mkdir(join(dir, "profile"), { mode: 0o700 });
      await writeFile(join(dir, "profile", "Local State"), JSON.stringify({ intl: { app_locale: "fr" } }), { flag: "wx" });
    }
    context = await start(dir, asset, executable, locale);
    if (field !== "baseline") {
      const selection = field === "positive" ? "Enabled" : "Disabled";
      const control = await flagControl(context, flagId);
      if (!/^Default\b/.test(await control.inputValue())) throw new Error("Expected a fresh experiment profile.");
      await control.selectOption({ label: selection });
      await context.close();
      context = await start(dir, asset, executable, locale);
      const restored = await flagControl(context, flagId);
      if (await restored.inputValue() !== selection) throw new Error("Experiment did not persist after restart.");
      await restored.page().close();
    }
    for (const spec of group) {
      const observed = await probes[spec.action](context, spec);
      console.log(asset.platform, locale, field, spec.id, observed.state, observed.detail);
      const row = output.get(spec.id);
      row[field] = observed.state;
      if (field === "baseline") row.enabled = observed.enabled ?? null;
    }
  } finally {
    await context?.close().catch(() => {});
    await rm(dir, { recursive: true, force: true, maxRetries: 4 });
  }
}

export async function runPlatformProbes(options) {
  const plan = platformPlan(options.asset.platform, options.prs, options.asset.proof);
  const output = new Map(plan.map((spec) => [spec.id, {
    id: spec.id, binding: assertionBinding(spec), locale: spec.locale, flag_id: spec.flagId ?? null, baseline: "inconclusive",
    positive: spec.flag ? "inconclusive" : null, negative: spec.flag ? "inconclusive" : null, enabled: null,
  }]));
  for (const locale of new Set(plan.map((spec) => spec.locale))) {
    const group = plan.filter((spec) => spec.locale === locale);
    await runGroup(options, group, "baseline", output);
    for (const flag of new Set(group.map((spec) => spec.flagId).filter(Boolean))) {
      const controls = group.filter((spec) => spec.flagId === flag);
      await runGroup(options, controls, "positive", output);
      await runGroup(options, controls, "negative", output);
    }
  }
  return [...output.values()];
}
