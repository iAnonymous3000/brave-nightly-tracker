const NEWS = "chrome-untrusted://news/";
const CONTENT = "chrome://settings/braveContent";
const READING = "chrome://read-later.top-chrome/";
const inconclusive = (detail) => ({ state: "inconclusive", detail });

async function onPage(context, check, failure) {
  let page;
  try {
    page = await context.newPage();
    page.setDefaultTimeout(8_000);
    return await check(page);
  } catch {
    return inconclusive(failure);
  } finally {
    await page?.close().catch(() => {});
  }
}

// #42585. This menu renders without opting in. The sidebar flag controls
// access to this particular WebUI, not which feeds it lists.
export async function probeNewsNavigation(context) {
  return onPage(context, async (page) => {
    await page.goto("chrome://flags/#brave-news-sidebar", { waitUntil: "domcontentloaded" });
    const flag = page.locator('flags-experiment#brave-news-sidebar select[data-internal-name="brave-news-sidebar"]');
    await flag.waitFor({ state: "visible" });
    const disabled = ["Disabled", "Default (Disabled)"].includes(await flag.inputValue());
    try {
      await page.goto(NEWS, { waitUntil: "domcontentloaded" });
    } catch (error) {
      if (!error?.message?.includes("net::ERR_INVALID_URL at " + NEWS)) throw error;
      if (disabled) {
        return { state: "absent", detail: "The News sidebar was disabled and its WebUI was unregistered." };
      }
      return inconclusive("The News sidebar could not be reached despite its flag.");
    }
    if (disabled || page.url() !== NEWS) throw new Error("Unexpected News route");
    const menu = page.locator('leo-button:has(> leo-icon[name="hamburger-menu"])');
    const dialog = menu.locator("dialog[open]");
    if (await dialog.count()) return inconclusive("News navigation was already open.");
    await menu.click();
    await dialog.waitFor({ state: "visible" });
    const navigation = dialog.locator("div").filter({ has: page.locator("button", { hasText: /^Following$/ }) });
    await navigation.locator(":scope > button").filter({ hasText: /^Following$/ }).click({ trial: true });
    const sections = await navigation.locator(":scope > details > summary:visible").allInnerTexts();
    const feeds = await navigation.locator(":scope > button").allInnerTexts();
    if (sections.map((s) => s.trim()).join("|") !== "Channels|Publishers") {
      return inconclusive("The expected News sections were not both visible.");
    }
    if (feeds.length === 1 && feeds[0].trim() === "Following") {
      return { state: "present", detail: "The open News sidebar menu showed Following, Channels and Publishers without For You. The feed was not enabled." };
    }
    return inconclusive("The News feed choices did not match the expected sidebar layout.");
  }, "Could not open and inspect the Brave News sidebar menu.");
}

// #41773. Observe the switch and disclosure only. Never change the user's
// consent, visit a missing page or contact the Internet Archive.
export async function probeWayback(context) {
  return onPage(context, async (page) => {
    await page.goto(CONTENT, { waitUntil: "domcontentloaded" });
    if (page.url() !== CONTENT) throw new Error("Unexpected Settings route");
    const section = page.locator("settings-brave-content-content");
    const parent = section.locator('settings-toggle-button[pref-key="brave.wayback_machine_enabled"]');
    await parent.locator("cr-toggle[checked]").waitFor({ state: "visible" });
    const row = section.locator('settings-toggle-button[pref-key="brave.wayback_machine_auto_check_enabled"]');
    const gate = await section.evaluate((el) => el.waybackMachineEnabledPref_?.value === true
      ? el.isWaybackMachineAutoCheckFeatureEnabled_ : null);
    if (gate === false && await row.evaluate((el) => el.hidden && !el.getClientRects().length)) {
      return { state: "absent", detail: "The Wayback prompt was on but the auto-check feature was disabled and its control hidden." };
    }
    if (gate !== true) return inconclusive("Could not establish the Wayback prompt and feature states.");
    const toggle = row.locator("cr-toggle");
    await toggle.waitFor({ state: "visible" });
    const disclosure = row.locator("#sub-label-text");
    await disclosure.waitFor({ state: "visible" });
    const value = await row.evaluate((el) => {
      const control = el.shadowRoot?.querySelector("cr-toggle");
      if (!control || control.disabled || el.disabled || el.pref?.key !== "brave.wayback_machine_auto_check_enabled"
        || el.pref.value !== el.checked || control.checked !== el.checked) return null;
      return el.checked;
    });
    if (value !== false
      || !/Automatically load saved versions from Wayback Machine on missing pages/.test(await toggle.getAttribute("aria-label"))
      || !(await disclosure.innerText()).includes("Brave sends the page URL to the Internet Archive")) {
      return inconclusive("The automatic Wayback option or its privacy disclosure could not be verified.");
    }
    return { state: "present", enabled: false,
      detail: "The Wayback auto-check switch was visible and off. Its disclosure explained URL sharing. No lookup was attempted." };
  }, "Could not verify the automatic Wayback option in Content settings.");
}

// #42658. Check both the actual empty state and the visible button geometry.
// Direct WebUI navigation measures the panel content, not toolbar access.
export async function probeReadingList(context) {
  return onPage(context, async (page) => {
    await page.setViewportSize({ width: 380, height: 680 });
    await page.goto(READING, { waitUntil: "domcontentloaded" });
    if (page.url() !== READING) throw new Error("Unexpected Reading List route");
    const app = page.locator("reading-list-app");
    await app.locator("sp-empty-state").waitFor({ state: "visible" });
    const footer = app.locator("sp-footer#footer:not([pinned])");
    await footer.locator('cr-button#currentPageActionButton[aria-label="Add current tab"]').waitFor({ state: "visible" });
    const measured = await footer.evaluate(async (el) => {
      await document.fonts.ready;
      const style = getComputedStyle(el);
      const frame = el.getBoundingClientRect();
      const button = el.querySelector("#currentPageActionButton").getBoundingClientRect();
      return {
        padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft],
        spacing: style.getPropertyValue("--leo-spacing-m").trim(),
        top: button.top - frame.top, bottom: frame.bottom - button.bottom,
        center: (frame.left + frame.right - button.left - button.right) / 2,
      };
    });
    const { padding, spacing, top, bottom, center } = measured;
    if (Math.abs(center) <= 1 && spacing === "8px" && padding.every((p) => p === spacing)
      && Math.abs(top - 8) <= 1 && Math.abs(bottom - 8) <= 1) {
      return { state: "present", detail: "The empty Reading List footer had 8 CSS pixels of padding on each side and a centered Add current tab button." };
    }
    return inconclusive("The empty Reading List footer did not match the expected spacing and alignment.");
  }, "Could not measure the empty, unpinned Reading List footer.");
}
