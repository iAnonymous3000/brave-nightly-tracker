// Fresh, offline profiles only. Inspect headings, controls and empty states,
// never the contents of ads, campaigns or orders. No Rewards opt-in needed.
const ROOT = "chrome://ads-internals/";
const PATTERNS = "Active conversion URL patterns";
const EVENTS = "Conversion events";
const ORDERS = "Extracted orders";
const inconclusive = (detail) => ({ state: "inconclusive", detail });

async function emptyTable(page, sections, title) {
  const section = sections.filter({
    has: page.getByRole("heading", { name: title + " (0)", exact: true }),
  });
  await section.locator("table tbody").waitFor({ state: "attached" });
  if (await section.locator("tbody tr").count()) throw new Error("Expected an empty diagnostics table");
  const headings = await section.locator("thead th:visible").allInnerTexts();
  return { section, headings: new Set(headings.map((text) => text.trim())) };
}

async function inspect(context, panel, check) {
  let page;
  let step = "open the Conversions tab in Ads Internals";
  try {
    page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto(ROOT, { waitUntil: "domcontentloaded" });
    if (page.url() !== ROOT) return inconclusive("The browser redirected Ads Internals.");
    await page.locator('nav a[href="/conversions"]').filter({ hasText: /^Conversions$/ }).click();
    await page.waitForURL(ROOT + "conversions");

    step = "verify the empty conversion URL patterns table";
    const sections = page.locator(".page-content .card-group .content-card > section");
    const patterns = await emptyTable(page, sections, PATTERNS);
    if (!patterns.headings.has("Campaign ID") || !patterns.headings.has("Ad Type")) {
      return inconclusive("The conversion URL patterns table was incomplete.");
    }
    if (panel === PATTERNS) return await check(patterns);

    step = "confirm the Ads Internals verbose mode setting";
    // Use the WebUI's own read-only feature value. The separate verbose
    // logging control restarts the browser and has no bearing on these panels.
    const verbose = await page.evaluate(async () => {
      const { loadTimeData } = await import("chrome://resources/js/load_time_data.js");
      return loadTimeData.getBoolean("adsInternalsVerboseModeEnabled");
    });
    if (verbose === false && await sections.count() === 1) {
      return { state: "absent", detail: `With verbose mode off, the Conversions tab showed only URL patterns. The ${panel} panel was hidden.` };
    }
    if (verbose !== true) return inconclusive("The Conversions panels did not match the verbose mode setting.");
    step = "verify the empty " + panel + " panel";
    return await check(await emptyTable(page, sections, panel));
  } catch {
    return inconclusive("Could not " + step + ".");
  } finally {
    await page?.close().catch(() => {});
  }
}

// brave/brave-core#42141
export async function probeConversionPatterns(context) {
  return inspect(context, PATTERNS, async ({ section, headings }) => {
    const separate = headings.has("Checkout URL Pattern") && headings.has("Thank You URL Pattern");
    if (!separate || headings.has("URL Pattern")
      || !await section.getByText("No conversion URL patterns are being matched.", { exact: true }).isVisible()) {
      return inconclusive("Could not verify separate checkout and thank-you columns in the empty URL patterns table.");
    }
    return { state: "present", detail: "The empty Conversions table showed separate Checkout URL Pattern and Thank You URL Pattern columns." };
  });
}

// brave/brave-core#42142. Exercise the filter itself without generating events.
export async function probeConversionEvents(context) {
  return inspect(context, EVENTS, async ({ section, headings }) => {
    const select = section.locator("select");
    const dates = section.locator('input[type="date"]');
    if (!headings.has("Placement ID") || !headings.has("Time") || headings.has("Event Type")
      || await select.inputValue() !== "day" || await dates.count() !== 0) {
      return inconclusive("Could not identify the default Conversion events table and date filter.");
    }
    await select.selectOption("custom");
    await dates.nth(1).waitFor();
    await dates.first().fill("2025-06-01");
    await dates.last().fill("2025-06-02");
    if (await dates.count() !== 2 || await dates.first().inputValue() !== "2025-06-01"
      || await dates.last().inputValue() !== "2025-06-02") {
      return inconclusive("The Conversion events filter did not retain the selected dates.");
    }
    await section.getByRole("button", { name: "Clear filter", exact: true }).click();
    await dates.first().waitFor({ state: "detached" });
    if (await select.inputValue() !== "day" || await select.locator("option:checked").innerText() !== "Last 24 hours"
      || !await section.getByText("No conversions match the selected date range.", { exact: true }).isVisible()) {
      return inconclusive("The Conversion events filter did not return to the default empty view.");
    }
    return { state: "present", detail: "The empty Conversion events panel accepted a custom date range and reset to the last 24 hours." };
  });
}

// brave/brave-core#42143
export async function probeExtractedOrders(context) {
  return inspect(context, ORDERS, async ({ section, headings }) => {
    const fields = ["Tab ID", "URL", "Order ID", "Order Value", "Order Currency"];
    if (!fields.every((field) => headings.has(field))
      || !await section.getByText(/^No orders have been extracted/).isVisible()) {
      return inconclusive("Could not verify the order columns and empty state.");
    }
    return { state: "present", detail: "The empty Extracted orders panel showed tab, URL, order ID, value and currency columns." };
  });
}

// brave/brave-core#42798. The empty UI can verify the revised schema and
// explanation, but cannot establish correct grouping of populated campaigns.
export async function probeCampaignOrderColumns(context) {
  return inspect(context, ORDERS, async ({ section, headings }) => {
    const explanation = section.locator("p").filter({ hasText: "one row per campaign" });
    if (!headings.has("Campaign ID") || headings.has("Matching Campaigns")
      || !await explanation.isVisible()) {
      return inconclusive("Could not verify the per-campaign order column and explanation.");
    }
    return { state: "present", detail: "Extracted orders showed Campaign ID and explained one row per campaign. No populated rows were tested." };
  });
}
