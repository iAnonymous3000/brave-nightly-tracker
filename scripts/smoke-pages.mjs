import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { FEED_PATH } from "../src/lib/published-feed.js";
import { checkCompatibility } from "./check-compatibility.mjs";

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function buildManifest(directory) {
  const manifest = {};
  for (const name of (await readdir(directory, { recursive: true })).sort()) {
    if (name === "assets") continue;
    if (name !== "index.html" && !/^assets\/[\w.-]+\.(?:js|css|png|svg|webp|woff2?)$/.test(name)) {
      throw new Error(`Unexpected file in Pages build: ${name}`);
    }
    manifest[name] = digest(await readFile(join(directory, name)));
  }
  if (!manifest["index.html"] || !Object.keys(manifest).some((name) => name.endsWith(".js"))) {
    throw new Error("Missing Pages entry point or JavaScript bundle.");
  }
  return manifest;
}

export async function verifyAssets(baseUrl, manifest, fetchImpl = fetch) {
  if (!manifest?.["index.html"]) throw new Error("Missing tested build manifest.");
  await Promise.all(Object.entries(manifest).map(async ([name, expected]) => {
    const url = new URL(name === "index.html" ? "./" : name, baseUrl);
    if (!url.href.startsWith(baseUrl)) throw new Error("Asset outside the Pages site.");
    const response = await fetchImpl(url, {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Pages ${name} returned HTTP ${response.status}.`);
    if (digest(Buffer.from(await response.arrayBuffer())) !== expected) {
      throw new Error(`Pages ${name} differs from the tested build.`);
    }
  }));
}

export async function verifyLiveQueue(browser, baseUrl, manifest) {
  const page = await browser.newPage();
  try {
    // Inspect the exact response rendered by this page. A second fetch could
    // straddle a scan publication or hit another copy in the CDN.
    let queue;
    const trace = [];
    const queueHost = (request) => {
      const parsed = new URL(request.url());
      return parsed.pathname.endsWith("/" + FEED_PATH) ? parsed.hostname : null;
    };
    page.on("response", (response) => {
      const host = queueHost(response);
      if (!host) return;
      trace.push(host + " HTTP " + response.status());
      if (response.ok()) queue = response;
    });
    page.on("requestfailed", (request) => {
      const host = queueHost(request);
      if (host) trace.push(host + " request failed");
    });
    page.on("pageerror", (error) => trace.push("browser " + error.name));
    const response = await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 20_000 });
    if (!response?.ok() || digest(await response.body()) !== manifest["index.html"]) {
      throw new Error("Pages root did not serve the tested index.");
    }
    try {
      await page.locator('.feed-summary[data-source="scheduled"]').waitFor({ timeout: 30_000 });
    } catch (error) {
      throw new Error("Scheduled queue did not render. " + (trace.join(", ") || "No queue request completed."), { cause: error });
    }
    await page.locator(".row").first().waitFor({ timeout: 10_000 });
    if (!queue) throw new Error("No successful public queue response was observed.");
    console.log("Public queue delivery", trace.join(", "));
    const { checks, verified } = checkCompatibility(await queue.json());
    if (checks === null) {
      await page.locator(".availability__missing").waitFor({ timeout: 5_000 });
    } else {
      const group = page.getByRole("group", { name: "Feature checks" });
      await group.getByText(`${checks} checks`, { exact: true }).waitFor({ timeout: 5_000 });
      await page.getByRole("button", { name: `Verified ${verified} ${verified === 1 ? "PR" : "PRs"}`, exact: true })
        .waitFor({ timeout: 5_000 });
    }
  } finally {
    await page.close();
  }
}

// Pages may still serve the preceding build while the CDN updates.
export async function retryPages(check, { wait = sleep, attempts = 6 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await check();
    } catch (error) {
      if (attempt >= attempts) throw error;
      console.warn(`Pages check ${attempt}/${attempts} failed, retrying in 30 seconds. ${error.message}`);
      await wait(30_000);
    }
  }
}

if (import.meta.main) {
  if (process.argv[2] === "--manifest") {
    console.log(JSON.stringify(await buildManifest("dist")));
  } else {
    const baseUrl = new URL(process.env.PAGES_URL);
    if (baseUrl.protocol !== "https:" || !baseUrl.pathname.endsWith("/")) throw new Error("Invalid Pages URL.");
    const manifest = JSON.parse(process.env.PAGES_MANIFEST);
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch();
    try {
      await retryPages(async () => {
        await verifyAssets(baseUrl.href, manifest);
        await verifyLiveQueue(browser, baseUrl.href, manifest);
      });
      console.log("Pages served the tested build and displayed the scheduled queue with matching availability.");
    } finally {
      await browser.close();
    }
  }
}
