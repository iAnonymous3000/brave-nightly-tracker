// brave/brave-core#42556. Measure the rendered Add buttons, not the presence
// of a CSS class. Both lists must have enough room to expose the old layout.
async function measure(page, category) {
  const url = "chrome://settings/content/" + category;
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const buttons = page.locator("site-list:visible cr-button#addSite:visible");
  await buttons.nth(1).waitFor();
  if (page.url() !== url) throw new Error("Unexpected Settings route");

  const rows = await buttons.evaluateAll(async (nodes, expected) => {
    await document.fonts.ready;
    return nodes.map((button) => {
      const list = button.getRootNode().host;
      const row = button.closest(".cr-row");
      const header = row?.querySelector("#listHeader");
      if (list?.category !== expected || !header?.innerText.trim() || !button.innerText.trim()) return null;
      const style = getComputedStyle(row);
      if (style.direction !== "ltr") return null;

      // The header box itself grows. Measure its rendered text to distinguish
      // a button adjacent to the label from one at the row's content edge.
      const range = document.createRange();
      range.selectNodeContents(header);
      const label = range.getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      const right = row.getBoundingClientRect().right
        - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
      if (!label.width || !rect.width || label.bottom <= rect.top || label.top >= rect.bottom) return null;
      return { type: list.categorySubtype, inset: right - rect.right, gap: rect.left - label.right };
    });
  }, category);

  if (rows.length !== 2 || !["allow", "block"].every((type) => rows.some((row) => row?.type === type))) {
    throw new Error("Expected both exception lists");
  }
  return rows;
}

export async function probeSiteList(context) {
  let page;
  try {
    page = await context.newPage();
    page.setDefaultTimeout(8_000);
    const rows = [...await measure(page, "javascript"), ...await measure(page, "popups")];
    if (rows.every(({ inset, gap }) => Math.abs(inset) <= 2 && gap >= 48)) {
      return { state: "present", detail: "All four Add buttons in JavaScript and pop-up exceptions aligned within 2 CSS pixels of the right content edge." };
    }
    if (rows.every(({ inset, gap }) => inset >= 48 && gap >= 0 && gap <= 24)) {
      return { state: "absent", detail: "All four Add buttons sat beside their labels with at least 48 CSS pixels unused on the right." };
    }
    return { state: "inconclusive", detail: "The four exception headers showed mixed alignment or too little space to distinguish the layouts." };
  } catch {
    return { state: "inconclusive", detail: "Could not measure both allow and block rows in JavaScript and pop-up exceptions." };
  } finally {
    await page?.close().catch(() => {});
  }
}
