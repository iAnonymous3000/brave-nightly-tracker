import { expect, test } from "./offline-tracker.js";

/**
 * The queue is keyboard-driven, and the two failure modes that matter cannot be
 * seen in jsdom: a global handler swallowing a link's own Enter, and shortcuts
 * firing while the search field has focus.
 */
test("keyboard layer drives the queue without stealing native keys", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem("brave-nightly-v3:settings", JSON.stringify({ useFixtures: true }));
    localStorage.setItem("brave-nightly-v3:cache:sample", JSON.stringify([
      { pr_number: 1001, title: "First PR", author: "a", merged_at: "2026-03-24", merged_at_full: "2026-03-24T07:00:00Z", url: "https://example.com/1001", labels: [], key_paths: [], file_paths: [], category: "UI/UX", impact: "high", summary: "one", is_feature: false, confidence: 0.9 },
      { pr_number: 1002, title: "Second PR", author: "b", merged_at: "2026-03-24", merged_at_full: "2026-03-24T06:00:00Z", url: "https://example.com/1002", labels: [], key_paths: [], file_paths: [], category: "UI/UX", impact: "high", summary: "two", is_feature: false, confidence: 0.9 },
    ]));
  });
  await page.goto("/");
  await page.waitForSelector(".row");

  // j/k move the cursor, x selects, s stars.
  await page.keyboard.press("j");
  await expect(page.locator('.row[data-active="true"]')).toContainText("First PR");
  await page.keyboard.press("j");
  await expect(page.locator('.row[data-active="true"]')).toContainText("Second PR");
  await page.keyboard.press("k");
  await expect(page.locator('.row[data-active="true"]')).toContainText("First PR");

  await page.keyboard.press("x");
  // Exact: the polite live region also says "PR 1001 selected".
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await page.keyboard.press("s");
  await expect(page.getByRole("button", { name: "Star PR 1001" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Details for PR 1001" })).toHaveAttribute("aria-expanded", "true");

  // "/" focuses search; typing there must not trigger shortcuts.
  await page.keyboard.press("/");
  await expect(page.locator("#tracker-queue-search")).toBeFocused();
  await page.keyboard.type("second");
  await expect(page.locator(".row")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("#tracker-queue-search")).toHaveValue("");
  await expect(page.locator(".row")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page.locator("#tracker-queue-search")).not.toBeFocused();

  // Tab/focus can change the active row without j/k. Shortcuts must follow it.
  await page.getByRole("link", { name: /Second PR/ }).focus();
  await page.keyboard.press("s");
  await expect(page.getByRole("button", { name: "Star PR 1002" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Star PR 1001" })).toHaveAttribute("aria-pressed", "true");

  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await settings.evaluate((button) => button.focus());
  await expect(settings).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();

  // Enter on a focused link must still activate the link, not the shortcut.
  const link = page.getByRole("link", { name: /First PR/ });
  await link.focus();
  const popup = page.waitForEvent("popup", { timeout: 4000 });
  await page.keyboard.press("Enter");
  const opened = await popup;
  await expect(opened).toHaveURL("https://github.com/brave/brave-core/pull/1001");
  await opened.close();
});
