// brave/brave-core#42557 fixed escaped HTML in the third-party exceptions
// notice. The sidebar also has a Shields link, but it opens a different page.
const COOKIES = "chrome://settings/cookies";
const SHIELDS = "chrome://settings/content/braveShields";

export async function probeShields(context) {
  let page;
  let step = "open the cookie exceptions page";
  try {
    page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto(COOKIES, { waitUntil: "domcontentloaded" });

    step = "identify the third-party cookie exceptions notice";
    const header = page.locator("site-list#allow3pcExceptionsList:visible #listHeader + b:visible");
    await header.waitFor();
    const notice = await header.evaluate((node) => {
      const list = node.getRootNode().host;
      return list?.category === "cookies" && list.cookiesExceptionType === "third-party"
        ? node.innerText.trim() : "";
    });
    if (page.url() !== COOKIES || !notice) {
      return { state: "inconclusive", detail: "The cookie exceptions notice could not be identified." };
    }

    const link = header.getByRole("link");
    if (/<\/?a\b/i.test(notice)) {
      return { state: "absent", detail: "The cookie exceptions notice rendered literal link markup." };
    }
    if (await link.count() !== 1 || !await link.isVisible() || !(await link.innerText()).trim()) {
      return { state: "inconclusive", detail: "Could not identify a single visible link in the cookie exceptions notice." };
    }
    // Follow only the expected internal link. Do not navigate to a destination
    // supplied by unexpected markup or visit the target directly.
    if (await link.getAttribute("href") !== SHIELDS) {
      return { state: "absent", detail: "The cookie exceptions link pointed somewhere other than Shields status." };
    }

    step = "follow the cookie exceptions link to Shields status";
    await link.click();
    await page.waitForURL(SHIELDS, { waitUntil: "domcontentloaded" });

    step = "confirm both Shields exception lists";
    const subpage = page.locator("settings-subpage:visible");
    const heading = subpage.getByRole("heading", { level: 1 });
    await heading.waitFor();
    const headers = subpage.locator("site-list:visible #listHeader:visible");
    await headers.nth(1).waitFor();
    // Check the visible list headings and their actual categories, independent
    // of the browser language. A changed address alone is insufficient.
    const controls = await headers.evaluateAll((nodes) => nodes.map((node) => {
      const list = node.getRootNode().host;
      return node.innerText.trim() && list?.category === "braveShields" ? list.categorySubtype : null;
    }));
    if (page.url() !== SHIELDS || !(await heading.innerText()).trim()
      || !controls.includes("block") || !controls.includes("allow")) {
      return { state: "inconclusive", detail: "The destination did not show both expected Shields lists." };
    }
    return { state: "present", detail: "The cookie exceptions link opened Shields status with visible Shields Down and Shields Up lists." };
  } catch {
    return { state: "inconclusive", detail: `Could not ${step}.` };
  } finally {
    await page?.close().catch(() => {});
  }
}
