import { expect, test } from "./offline-tracker.js";

async function expectMobileLayoutToHold(page) {
  const result = await page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;
    const documentWidth = Math.max(
      document.documentElement.scrollWidth,
      document.body?.scrollWidth || 0,
    );
    const viewportHeight = document.documentElement.clientHeight;
    const smallTargets = Array.from(document.querySelectorAll("button, input, textarea, select, [role='switch']"))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width > 0
          && rect.height > 0
          && rect.bottom >= 0
          && rect.top <= viewportHeight
          && style.display !== "none"
          && style.visibility !== "hidden";
      })
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width < 44 || rect.height < 44;
      })
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          label: (element.getAttribute("aria-label") || element.textContent || element.getAttribute("placeholder") || element.tagName)
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 80),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        };
      });

    return {
      overflowX: documentWidth - viewportWidth,
      smallTargets,
    };
  });

  expect(result.overflowX).toBeLessThanOrEqual(0);
  expect(result.smallTargets).toEqual([]);
}

/**
 * Size and on-screen-ness are not enough: a correctly sized button under a
 * floating bar passes every other check here and is still unclickable.
 */
async function expectNothingCovers(page, labels) {
  const covered = await page.evaluate((wanted) => wanted.map((label) => {
    const button = Array.from(document.querySelectorAll("button"))
      .find((candidate) => (candidate.textContent || "").includes(label));
    if (!button) return { label, missing: true };

    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    if (!hit || hit === button || button.contains(hit)) return null;
    return { label, coveredBy: hit.className || hit.tagName };
  }).filter(Boolean), labels);

  expect(covered).toEqual([]);
}

test("fixture workflow stays usable on mobile", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Brave Nightly Tracker" })).toBeVisible();
  await expectMobileLayoutToHold(page);

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("switch", { name: "Sample data" }).click();
  await page.getByRole("button", { name: "Close settings" }).click();
  // The empty state carries its own call to action; that is the first-run path.
  await page.getByRole("main").getByRole("button", { name: "Run sample scan" }).click();

  await expect(page.getByText("Add wallet network health indicator")).toBeVisible();
  await expect(page.getByText("Improve Shields onboarding copy for cookie blocking")).toBeVisible();
  await expectMobileLayoutToHold(page);

  await page.getByRole("button", { name: "Select visible" }).click();
  await expect(page.getByText("3 selected", { exact: true })).toBeVisible();
  await expectMobileLayoutToHold(page);

  // The expanded detail is where overrides and evidence live, so it has to
  // clear the same touch-target and overflow bar as the collapsed queue.
  await page.getByRole("button", { name: "Details for PR 86123" }).click();
  await expect(page.getByText("components/brave_wallet_ui/panel/network_health.tsx")).toBeVisible();
  await expectMobileLayoutToHold(page);

  // With a selection active, the queue's own footer actions must stay reachable
  // at the bottom of the page rather than sitting under the selection bar.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(200);
  await expectNothingCovers(page, ["Select visible", "as read", "Copy visible summary"]);
  await expectMobileLayoutToHold(page);

  await page.locator("#tracker-queue-search").fill("wallet");
  await expect(page.locator(".selectionbar__hidden")).toContainText("2 hidden");
  await expectMobileLayoutToHold(page);
  await page.screenshot({ path: testInfo.outputPath("mobile-expanded-selection.png"), fullPage: true });

  await page.getByRole("button", { name: "Clear selection" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await expectMobileLayoutToHold(page);
  await page.screenshot({ path: testInfo.outputPath("mobile-settings.png") });
});

test("long titles and paths remain readable at enlarged text size", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("brave-nightly-v3:settings", JSON.stringify({ useFixtures: true }));
    localStorage.setItem("brave-nightly-v3:cache:sample", JSON.stringify([
      { pr_number: 1001, title: `Fix ${"unbroken".repeat(35)}`, category: "UI/UX", impact: "high", confidence: 0.9,
        merged_at_full: "2026-09-04T07:00:00Z", labels: ["label/".repeat(30)],
        key_paths: [`components/${"long_path_".repeat(25)}.tsx`], file_paths: [] },
    ]));
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Details for PR 1001" }).click();
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await expectMobileLayoutToHold(page);
  await page.screenshot({ path: testInfo.outputPath("mobile-long-content.png"), fullPage: true });
});
