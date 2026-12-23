import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

// Match the inert document URL used by CaptchaMetricsBrowserTest. All
// documents are synthetic. Never contact a provider or load a challenge.
const fixture = "https://www.google.com/recaptcha/api2/anchor";
const control = "https://counts.invalid/ordinary";
const prefix = "Brave.CaptchaCount.";
const totals = [prefix + "Total", prefix + "Google"];

export function observedCounts(samples) {
  return Array.isArray(samples) && totals.every((name) => {
    const matches = samples.filter((item) => item?.name === name);
    const [item] = matches;
    return matches.length === 1 && item.count === 1 && item.sum === 1
      && item.buckets?.length === 1 && item.buckets[0]?.count === 1
      && item.buckets[0].low === 1 && item.buckets[0].high === 2;
  });
}

async function histograms(context) {
  const client = await context.browser().newBrowserCDPSession();
  try {
    return (await client.send("Browser.getHistograms", { query: prefix })).histograms;
  } finally {
    await client.detach();
  }
}

async function localCounts(page) {
  await page.goto("chrome://local-state/");
  if (page.url() !== "chrome://local-state/") throw new Error("Missing local diagnostics.");
  const { brave } = JSON.parse(await page.locator("body").innerText());
  if (brave.p3a?.enabled?.value !== false || !/^\d{16,18}$/.test(brave.misc_metrics?.captcha_last_record_time?.value)) {
    throw new Error("Unable to confirm the experiment or disabled reporting.");
  }
  return brave.misc_metrics.captcha_dict.value;
}

export function onePendingSample(counts) {
  return counts?.all?.total === 1 && counts?.google?.total === 1
    && Object.keys(counts).every((key) => key === "all" || key === "google");
}

// On a closed, disposable browser only, advance just the metric's reporting
// interval. Never alter a system clock, histogram value or captured count.
async function expireInterval(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || await realpath(path) !== path) throw new Error("Unexpected state file.");
  const saved = JSON.parse(await readFile(path, "utf8"));
  const metrics = saved.brave?.misc_metrics;
  if (saved.brave?.p3a?.enabled !== false || !onePendingSample(metrics?.captcha_dict)
    || !/^\d{16,18}$/.test(metrics.captcha_last_record_time)) throw new Error("Missing local counters.");
  metrics.captcha_last_record_time = String(BigInt(metrics.captcha_last_record_time) - 86400_000_000n);
  await writeFile(path, JSON.stringify(saved), { flag: "w" });
}

async function privateMetrics({ profile, session }) {
  const userData = dirname(profile);
  if (basename(profile) !== "Default" || basename(userData) !== "profile"
    || !/^nightly-journey-[a-zA-Z0-9]{6}$/.test(basename(dirname(userData)))) return "inconclusive";
  await mkdir(userData, { mode: 0o700 });
  const path = join(userData, "Local State");
  await writeFile(path, JSON.stringify({ brave: { p3a: { enabled: false } } }), { mode: 0o600, flag: "wx" });

  const captured = await session(async (context) => {
    await context.setOffline(true);
    // Only --incognito's first tab is a real user private window. New tabs
    // created by automation can belong to a different profile.
    const [privateTab] = context.pages();
    await privateTab.goto("chrome://newtab/");
    await privateTab.getByText("Private window", { exact: true }).first().waitFor();
    if (await privateTab.title() !== "Private New Tab") return "inconclusive";
    const diagnostics = await context.newPage();
    if (Object.keys(await localCounts(diagnostics)).length || (await histograms(context)).length) return "inconclusive";
    console.log("Confirmed private window and disabled reporting");
    const served = [];
    await privateTab.route("**/*", (route) => {
      const request = route.request();
      const target = request.url();
      if (![control, fixture].includes(target) || !request.isNavigationRequest()) return route.abort();
      served.push(target);
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Offline metric fixture</title>" });
    });
    for (const url of [control, fixture]) {
      await privateTab.goto(url);
      if (privateTab.url() !== url || await privateTab.title() !== "Offline metric fixture") return "inconclusive";
      const counts = await localCounts(diagnostics);
      if (url === control && Object.keys(counts).length) return "inconclusive";
      if (url === fixture && !onePendingSample(counts)) return "unobserved";
    }
    return served.length === 2 && served[0] === control && served[1] === fixture ? "captured" : "inconclusive";
  });
  if (captured !== "captured") return captured;
  console.log("Confirmed a single private fixture sample and a clean control");
  await expireInterval(path);
  return session(async (context) => {
    await context.setOffline(true);
    if (Object.keys(await localCounts(await context.newPage())).length) return "inconclusive";
    return observedCounts(await histograms(context)) ? "passed" : "unobserved";
  });
}

export const metricsProbes = { "private-metrics": { journey: privateMetrics } };
