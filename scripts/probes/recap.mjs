// Desktop en-US, fresh regular profile. The Stats menu does not need the
// promo's 100 blocked requests. The empty Recap also uses the real card fit.
const RECAP = "chrome://recap/";
const NEW_TAB = "chrome://newtab/";
const inconclusive = (detail) => ({ state: "inconclusive", detail });

async function withStats(context, check) {
  let page;
  try {
    page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto(NEW_TAB, { waitUntil: "domcontentloaded" });
    if (page.url() !== NEW_TAB) return inconclusive("The browser redirected the new tab page.");
    const stats = page.locator(".ads-blocked").filter({ hasText: "Trackers & ads blocked" });
    await stats.locator(".value").waitFor({ state: "visible" });
    const enabled = await page.evaluate(() => window.loadTimeData?.getBoolean("recapFeatureEnabled"));
    if (typeof enabled !== "boolean") return inconclusive("The new tab page did not report its Recap flag.");
    return await check(page, stats, enabled);
  } catch {
    return inconclusive("The new tab page or its Stats widget was unavailable.");
  } finally {
    await page?.close().catch(() => {});
  }
}

async function confirmDestination(page) {
  await page.waitForURL(RECAP, { waitUntil: "domcontentloaded" });
  await page.locator(".recap-card .slide h2").filter({
    hasText: /^(Nothing to recap yet|Your Brave Shields recap is here!)$/,
  }).waitFor({ state: "visible" });
}

// brave/brave-core#42698 added the link. A direct navigation cannot prove it.
export async function probeRecap(context) {
  return withStats(context, async (page, stats, enabled) => {
    const menu = page.locator("leo-buttonmenu").filter({ hasText: "Hide stats card" });
    const items = menu.locator("leo-menu-item");
    const hide = items.filter({ hasText: /^\s*Hide stats card\s*$/ });
    try {
      await stats.hover();
      if (await hide.isVisible()) return inconclusive("The Stats menu was already open.");
      await menu.locator("leo-button[slot=anchor-content]").click();
      // Confirm the menu actually opened without hiding the widget.
      await hide.click({ trial: true });
      if (!enabled && await items.count() === 1) {
        return { state: "absent", detail: "The open Stats menu showed only Hide stats card. Recap was disabled." };
      }
    } catch {
      return inconclusive("Could not open and verify the Stats menu.");
    }
    if (!enabled) return inconclusive("Unexpected menu entries while Recap was disabled.");
    try {
      await items.filter({ hasText: /^\s*Launch Brave recap\s*$/ }).click();
      await confirmDestination(page);
      return { state: "present", detail: "Launch Brave recap in the Stats menu opened the Recap page and rendered its heading." };
    } catch {
      return inconclusive("Recap was enabled, but the Stats menu link or its destination could not be verified.");
    }
  });
}

// brave/brave-core#42849 keeps a wide 800 × 500 card in short desktop windows.
// Parent padding varies by build. Check the rendered bounds after the entrance
// animation, allowing for CSS pixel rounding at fractional zoom.
function measureCard() {
  const card = document.querySelector(".recap-card");
  if (!card || card.getAnimations().some((a) => a.playState === "running")) return false;
  const { clientWidth: width, clientHeight: height } = document.documentElement;
  const padding = getComputedStyle(card.parentElement);
  const left = parseFloat(padding.paddingLeft);
  const right = width - parseFloat(padding.paddingRight);
  const top = parseFloat(padding.paddingTop);
  const bottom = height - parseFloat(padding.paddingBottom);
  const expected = Math.min(1, (right - left) / 800, (bottom - top) / 500);
  const zoom = parseFloat(getComputedStyle(card).zoom);
  const rect = card.getBoundingClientRect();
  return width === 1200 && height === 400 && matchMedia("(hover: hover) and (pointer: fine)").matches
    && expected > 0 && expected < 1 && Math.abs(zoom - expected) < 0.002
    && Math.abs(rect.width - 800 * expected) < 1 && Math.abs(rect.height - 500 * expected) < 1
    && rect.left >= left - 1 && rect.top >= top - 1 && rect.right <= right + 1 && rect.bottom <= bottom + 1;
}

export async function probeRecapLayout(context) {
  return withStats(context, async (page, _stats, enabled) => {
    try {
      await page.setViewportSize({ width: 1200, height: 400 });
      await page.goto(RECAP, { waitUntil: "domcontentloaded" });
    } catch (error) {
      // The disabled WebUI is unregistered. A timeout or generic browser
      // failure is not evidence that the feature was absent.
      if (!enabled && error?.message?.includes("net::ERR_INVALID_URL at " + RECAP)) {
        return { state: "absent", detail: "Recap was disabled and the browser rejected the Recap page URL." };
      }
      return inconclusive("Could not load the Recap page in a short desktop viewport.");
    }
    if (!enabled) return inconclusive("The Recap page loaded despite a disabled feature flag.");
    try {
      await confirmDestination(page);
      await page.waitForFunction(measureCard);
      return { state: "present", detail: "The wide Recap card scaled down to fit a 1200 × 400 desktop viewport." };
    } catch {
      return inconclusive("Could not confirm that the wide Recap card fit the short desktop viewport.");
    }
  });
}
