import { expect, test } from "@playwright/test";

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

test("fixture workflow stays usable on mobile", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "brave-core / nightly tracker" })).toBeVisible();
  await expectMobileLayoutToHold(page);

  await page.getByRole("button", { name: "settings" }).click();
  await page.getByRole("switch", { name: "Fixture mode" }).click();
  await page.getByRole("button", { name: "close settings" }).click();
  await page.getByRole("button", { name: "Run fixture scan" }).click();

  await expect(page.getByText("Add wallet network health indicator")).toBeVisible();
  await expect(page.getByText("Improve Shields onboarding copy for cookie blocking")).toBeVisible();
  await expectMobileLayoutToHold(page);

  await page.getByRole("button", { name: "select visible" }).click();
  await expect(page.getByText("3 selected")).toBeVisible();
  await expectMobileLayoutToHold(page);
});
