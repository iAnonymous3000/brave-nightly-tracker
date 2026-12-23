// @vitest-environment node
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { metricsProbes, observedCounts, onePendingSample } from "../../scripts/native-desktop/metrics.mjs";
import { metricsCases } from "./native-metrics.js";

const fixture = "https://www.google.com/recaptcha/api2/anchor";
const pending = { all: { total: 1 }, google: { total: 1 } };
const histograms = ["Total", "Google"].map((key) => ({
  name: "Brave.CaptchaCount." + key, count: 1, sum: 1, buckets: [{ low: 1, high: 2, count: 1 }],
}));

test("bind the incognito experiment only to its implementing source file and explicit topic", () => {
  const [recipe] = metricsCases;
  expect(recipe.path).toBe("browser/misc_metrics/captcha_metrics.cc");
  expect(recipe.match.test("[p3a] Collect captcha metrics from incognito windows")).toBe(true);
  expect(recipe.match.test("[p3a] Collect captcha metrics from private windows")).toBe(true);
  expect(recipe.match.test("Revert [p3a] Collect captcha metrics from incognito windows")).toBe(false);
  expect(recipe.description).toContain("explicitly enabled");
});

test("require a single sample in both local histograms, independent of activation counters", () => {
  expect(onePendingSample(pending)).toBe(true);
  expect(onePendingSample({ ...pending, all: { total: 2 } })).toBe(false);
  expect(onePendingSample({ ...pending, cloudflare: { total: 1 } })).toBe(false);
  expect(observedCounts([...histograms, { name: "Brave.CaptchaCount.Google.UserActivated" }])).toBe(true);
  const [all, google] = histograms;
  for (const invalid of [[all], [google], [all, google, google], [all, { ...google, count: 2 }],
    [all, { ...google, sum: 0 }], [all, { ...google, buckets: [] }],
    [all, { ...google, buckets: [{ count: 1, low: 0, high: 1 }] }]]) {
    expect(observedCounts(invalid)).toBe(false);
  }
});

async function simulate({ privateWindow = true, reporting = false, earlierCount = false } = {}) {
  const folder = await mkdtemp(join(await realpath(tmpdir()), "nightly-journey-"));
  const profile = join(folder, "profile", "Default");
  const path = join(folder, "profile", "Local State");
  const started = 13442513848547320n;
  let launch = 0, requests = 0;
  const session = async (task) => {
    launch++;
    const saved = JSON.parse(await readFile(path, "utf8"));
    expect(saved.brave.p3a.enabled).toBe(false);
    let count = earlierCount && launch === 1 ? pending : {};
    if (launch === 2) {
      expect(saved.brave.misc_metrics.captcha_dict).toEqual(pending);
      expect(saved.brave.misc_metrics.captcha_last_record_time).toBe(String(started - 86400_000_000n));
    }
    let route, current, offline;
    const privateTab = {
      getByText: () => ({ first: () => ({ waitFor: vi.fn() }) }),
      url: () => current,
      title: () => current.startsWith("chrome:") ? privateWindow ? "Private New Tab" : "New Tab" : "Offline metric fixture",
      route: (pattern, callback) => { expect(pattern).toBe("**/*"); route = callback; },
      goto: async (url) => {
        current = url;
        if (url.startsWith("chrome:")) return;
        expect(offline).toBe(true);
        requests++;
        await route({
          request: () => ({ url: () => url, isNavigationRequest: () => true }),
          fulfill: ({ body }) => { expect(body).not.toContain("script"); if (url === fixture) count = pending; },
        });
      },
    };
    const result = await task({
      setOffline: (value) => { offline = value; },
      pages: () => [privateTab],
      newPage: () => ({
        goto: vi.fn(), url: () => "chrome://local-state/",
        locator: () => ({ innerText: () => JSON.stringify({ brave: {
          p3a: { enabled: { value: reporting } },
          misc_metrics: { captcha_last_record_time: { value: String(started) }, captcha_dict: { value: count } },
        } }) }),
      }),
      browser: () => ({ newBrowserCDPSession: () => ({
        send: () => ({ histograms: launch === 2 ? histograms : [] }), detach: vi.fn(),
      }) }),
    });
    saved.brave.misc_metrics = { captcha_last_record_time: String(started), captcha_dict: count };
    await writeFile(path, JSON.stringify(saved));
    return result;
  };
  try {
    const result = await metricsProbes["private-metrics"].journey({ profile, session });
    return { result, launch, requests };
  } finally {
    await rm(folder, { recursive: true });
  }
}

test("simulate day rollover with local counts intact and P3A disabled", async () => {
  expect(await simulate()).toEqual({ result: "passed", launch: 2, requests: 2 });
});

test("refuse a regular window, pre-existing count or enabled reporting", async () => {
  for (const options of [{ privateWindow: false }, { earlierCount: true }]) {
    expect(await simulate(options)).toEqual({ result: "inconclusive", launch: 1, requests: 0 });
  }
  await expect(simulate({ reporting: true })).rejects.toThrow("disabled reporting");
});
