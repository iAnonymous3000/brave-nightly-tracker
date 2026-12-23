const unknown = (detail) => ({ state: "inconclusive", detail });

// Intercept both effects before the Recap application initializes. If either
// hook is unavailable we do not exercise any share button.
function interceptShares() {
  const links = [];
  const copies = [];
  const clipboard = Object.freeze({
    write: async (items) => { copies.push(items.map((item) => item.types.join(","))); },
  });
  const open = (url) => { links.push(url); return null; };
  Object.defineProperty(navigator, "clipboard", { value: clipboard });
  Object.defineProperty(window, "open", { value: open, configurable: false, writable: false });
  window.capturedShares = () => navigator.clipboard === clipboard && window.open === open && { links, copies };
}

export function attributedShares({ links, copies }) {
  if (links.length !== 2 || copies.length !== 2 || copies.some((items) =>
    items.length !== 1 || items[0] !== "image/png")) return false;
  const destinations = ["https://x.com/intent/post", "https://www.reddit.com/r/brave_browser/submit"];
  const campaign = "https://brave.com/download/?mtm_campaign=recap-26&ref=REC026";
  let first;
  return links.every((value, index) => {
    const url = URL.parse(value);
    if (!url || url.origin + url.pathname !== destinations[index] || url.username || url.password || url.hash) return false;
    const texts = url.searchParams.getAll("text");
    if (texts.length !== 1 || !/\b360\b/.test(texts[0]) || !texts[0].endsWith(" " + campaign)) return false;
    first ??= texts[0];
    return first === texts[0];
  });
}

export async function recapSharing(context) {
  let page;
  let stage = "new tab page";
  try {
    page = await context.newPage();
    await page.goto("chrome://newtab/", { waitUntil: "domcontentloaded" });
    if (page.url() !== "chrome://newtab/") return unknown("The new tab page redirected.");
    await page.locator("main").waitFor();
    const enabled = await page.evaluate(() => window.loadTimeData?.getBoolean("recapFeatureEnabled"));
    stage = "Recap page";
    await page.addInitScript(interceptShares);
    try {
      await page.goto("chrome://recap/", { waitUntil: "domcontentloaded" });
    } catch (error) {
      if (enabled === false && error.message.includes("net::ERR_INVALID_URL at chrome://recap/")) {
        return { state: "absent", detail: "Recap was disabled and the browser rejected the Recap page URL." };
      }
      return unknown("The Recap page failed to open.");
    }
    if (enabled !== true || page.url() !== "chrome://recap/") return unknown("Recap flag and destination did not agree.");
    stage = "synthetic Recap stats";
    await page.getByRole("heading", { name: "Your Brave Shields recap is here!", exact: true }).waitFor();
    if (await page.evaluate(() => window.loadTimeData?.getString("adsBlocked")) !== "360") {
      return unknown("The browser did not use the synthetic Recap stats.");
    }
    stage = "Recap share image";
    for (let i = 1; i <= 5; i++) {
      await page.locator('[role="progressbar"][aria-valuenow="' + i + '"]').waitFor({ state: "attached" });
      if (i < 5) await page.keyboard.press("ArrowRight");
    }
    await page.locator(".share-frame img").evaluate((image) => image.decode());
    stage = "intercepted share buttons";
    for (const name of ["Post on X", "Post on Reddit"]) {
      if (!await page.evaluate(() => !!window.capturedShares?.())) return unknown("Share interception unavailable.");
      await page.getByRole("button", { name, exact: true }).click();
    }
    const captured = await page.evaluate(() => window.capturedShares());
    if (captured && attributedShares(captured)) {
      return { state: "present", detail: "Both intercepted buttons generated the same attributed Recap link with the synthetic stats." };
    }
    return unknown("The captured Recap share destinations or image writes did not match.");
  } catch {
    return unknown("Could not confirm the " + stage + ".");
  } finally {
    await page?.close().catch(() => {});
  }
}

// An offline carousel can be empty or loading. Confirm removal of its shipped
// labels as well as its absence in a working Discover panel.
export async function newsSuggestions(context) {
  let sidebar, settings;
  let stage = "News sidebar";
  try {
    sidebar = await context.newPage();
    await sidebar.goto("chrome-untrusted://news/", { waitUntil: "domcontentloaded" });
    if (sidebar.url() !== "chrome-untrusted://news/") return unknown("The News sidebar redirected.");
    stage = "Customize action";
    [settings] = await Promise.all([
      context.waitForEvent("page"),
      sidebar.locator('leo-button[title="Customize"]').click(),
    ]);
    await settings.waitForURL("chrome://newtab/", { waitUntil: "domcontentloaded" });
    stage = "enabled News panel";
    const panel = settings.locator("#brave-news-configure");
    await panel.getByRole("switch", { name: "Enable Brave News", checked: true }).waitFor();
    await panel.getByRole("searchbox").waitFor();
    stage = "Discover controls";
    for (const title of ["Following", "Discover", "Channels"]) await panel.getByText(title, { exact: true }).waitFor();
    const removed = await panel.evaluate((element) => {
      const data = window.loadTimeData;
      return data?.getString("BRAVE_NEWS_DISCOVER_TITLE") === "Discover"
        && data.getString("BRAVE_NEWS_BROWSE_CHANNELS_HEADER") === "Channels"
        && data.valueExists("BRAVE_NEWS_POPULAR_TITLE")
        && ["SUGGESTIONS_TITLE", "SUGGESTIONS_SUBTITLE", "SOURCES_RECOMMENDATION"].every((key) =>
          !data.valueExists("BRAVE_NEWS_" + key))
        && !/suggestions/i.test(element.textContent);
    });
    if (!removed) return unknown("The News panel did not confirm removal of the Suggestions labels.");
    return { state: "present", detail: "The active News Customize panel showed Discover and Channels without the Suggestions section or its labels." };
  } catch {
    return unknown("Could not confirm the " + stage + ".");
  } finally {
    await settings?.close().catch(() => {});
    await sidebar?.close().catch(() => {});
  }
}
