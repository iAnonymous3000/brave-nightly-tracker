import { probeJsCopy } from "./probes/copy-js.mjs";
import { seedDesktopFixture } from "./probes/desktop-fixtures.mjs";
import { desktopProbes } from "./probes/desktop-extra.mjs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { PROBES } from "../src/lib/availability.js";
import { probePinnedTabs } from "./probes/pinned-tabs.mjs";
import { probeRecap, probeRecapLayout } from "./probes/recap.mjs";
import { probeWelcome } from "./probes/welcome.mjs";
import { probeShields } from "./probes/shields.mjs";
import { probeSiteList } from "./probes/site-list.mjs";

import { probeConversionPatterns, probeConversionEvents, probeExtractedOrders, probeCampaignOrderColumns } from "./probes/diagnostics.mjs";
import { probeAccountSearch, probeAliasPromo, probeWelcomeImport, seedImportSource } from "./probes/onboarding.mjs";
import { probeNewsNavigation, probeWayback, probeReadingList } from "./probes/content-ui.mjs";
import { probeLeoLayout, probeLeoTriggers, probeLeoFiles, probeWorkspaces } from "./probes/leo.mjs";
import { probeTabReset, probeSharedDuplicate, tabFixtureOptions } from "./probes/tab-actions.mjs";
import { probeFlagEntry, probeLabel, probeNamedSwitch } from "./probes/labels.mjs";
import { tabCycleMru, copyCleanSelection } from "./probes/shortcuts.mjs";

const probes = {
  ...desktopProbes,
  "copy-js": probeJsCopy,
  "conversion-patterns": probeConversionPatterns,
  "conversion-events": probeConversionEvents,
  "extracted-orders": probeExtractedOrders,
  "campaign-orders": probeCampaignOrderColumns,
  "account-search": probeAccountSearch,
  "alias-promo": probeAliasPromo,
  "welcome-import": probeWelcomeImport,
  "news-nav": probeNewsNavigation,
  wayback: probeWayback,
  "reading-list": probeReadingList,
  "leo-layout": probeLeoLayout,
  "leo-triggers": probeLeoTriggers,
  "leo-files": probeLeoFiles,
  spaces: probeWorkspaces,
  "tab-reset": probeTabReset,
  "shared-duplicate": probeSharedDuplicate,
  "tab-cycle": tabCycleMru,
  "copy-selection": copyCleanSelection,
  "appearance-switch": probeNamedSwitch,
  "get-started-switch": probeNamedSwitch,
  "content-switch": probeNamedSwitch,
  "settings-label": probeLabel,
  "flag-entry": probeFlagEntry,
  "newtab-label": probeLabel,
  "leo-label": probeLabel,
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
    XDG_CONFIG_HOME: join(folder, ".config"), XDG_CACHE_HOME: folder,
  };
  if (process.platform === "darwin") env.CFFIXED_USER_HOME = folder;
  const tabFixture = options.fixture === "tabs" ? tabFixtureOptions : null;
  for (const key of ["DISPLAY", "XAUTHORITY"]) if (process.env[key]) env[key] = process.env[key];
  const context = await chromium.launchPersistentContext(join(folder, "profile"), {
    executablePath: options.executable, headless: options.headless ?? false,
    chromiumSandbox: options.chromiumSandbox,
    env, locale: "en-US", viewport: { width: 1280, height: 800 }, timeout: 30_000,
    ignoreDefaultArgs: tabFixture?.ignoreDefaultArgs,
    args: [
      ...(tabFixture?.args || []),
      ...(options.captchaMetrics === true ? ["--incognito", "--enable-features=CaptchaMetricsCollection"] : []),
      ...(options.fixture === "native-ui" || options.nativeTabTree === true ? ["--force-renderer-accessibility=complete"] : []),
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
    const engine = /\bChromium:\s*(\d+\.\d+\.\d+\.\d+)\b/i.exec(text);
    if (options.expectedChromium && engine?.[1] !== options.expectedChromium) {
      throw new Error("Unexpected Chromium version.");
    }
    if (engine) options.onChromium?.(engine[1]);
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
    if (options.fixture === "import") await seedImportSource(dir);
    await seedDesktopFixture(dir, options.fixture);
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
      const observe = probes[spec.action ?? spec.id];
      if (!observe) throw new Error("No approved browser action");
      const observation = await observe(context, spec).catch(() => ({
        state: "inconclusive", detail: "Browser action did not complete.",
      }));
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

export async function runProbes(options, specs = PROBES) {
  const defaults = {}, on = {}, off = {};
  // Stateful tests and the zero-permission tab fixture must not alter
  // the baseline of unrelated tests. Controls get separate clean profiles.
  const groups = new Map();
  for (const spec of specs) {
    const key = spec.fixture === "keyboard" ? spec.id : spec.fixture || "standard";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(spec);
  }
  for (const group of groups.values()) {
    const launch = { ...options, fixture: group[0].fixture };
    Object.assign(defaults, await runGroup(launch, group, "default", null));
    const flags = new Set(group.map((spec) => spec.flagId).filter(Boolean));
    for (const flag of flags) {
      const subset = group.filter((spec) => spec.flagId === flag);
      Object.assign(on, await runGroup(launch, subset, "enabled", "Enabled"));
      Object.assign(off, await runGroup(launch, subset, "disabled", "Disabled"));
    }
  }
  return specs.map(({ id, flagId }) => ({
    id, flag_id: flagId ?? null,
    baseline: defaults[id]?.state ?? "inconclusive",
    enabled: defaults[id]?.enabled ?? null,
    positive: flagId ? on[id]?.state ?? "inconclusive" : null,
    negative: flagId ? off[id]?.state ?? "inconclusive" : null,
  }));
}

// Supplemental journeys may restart a browser, but can never nominate an
// existing profile. Check the running profile before any fixture interaction.
export async function withDisposableNightly(options, journey) {
  const directory = await mkdtemp(join(await realpath(options.tempRoot ?? tmpdir()), "nightly-journey-"));
  const profile = join(directory, "profile", "Default");
  async function session(task) {
    const fixture = options.fixture === "tabs" ? "tabs" : null;
    const context = await openBrowser(directory, { ...options, fixture, nativeTabTree: fixture === "tabs" });
    try {
      const version = await context.newPage();
      await version.goto("chrome://version/");
      if (version.url() !== "chrome://version/" || (await version.locator("#profile_path").innerText()).trim() !== profile
        || await realpath(profile) !== profile) throw new Error("Unexpected browser profile.");
      await version.close();
      const result = await task(context);
      // Only the isolated tab fixture can restore its synthetic tab strip.
      if (fixture === "tabs" && options.restoreTabs === true) return result;
      // Prevent session restore from reopening a fixture tab on the next
      // launch. In particular, opening Leo would eagerly load its history.
      const previous = context.pages();
      await context.newPage();
      for (const page of previous) await page.close();
      return result;
    } finally {
      await context.close();
    }
  }
  try {
    return await journey({ session, profile });
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
