// Assert literal UI copy, never interpolate a selector or navigate to a PR URL.
const urls = {
  "settings-label": "chrome://settings/",
  "newtab-label": "chrome://newtab/",
  "leo-label": "chrome://leo-ai/",
};

export async function probeLabel(context, spec) {
  const url = urls[spec.action];
  let page;
  try {
    if (!url || !spec.expected || !spec.previous) throw new Error("Missing label comparison");
    page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const current = page.getByText(spec.expected, { exact: true });
    await current.waitFor({ state: "visible", timeout: 4000 });
    const previous = page.getByText(spec.previous, { exact: true });
    if (page.url() === url && await current.count() === 1 && await previous.count() === 0
      && (await current.innerText()).trim() === spec.expected) {
      return { state: "present", detail: "Observed the exact new label and no copy of the prior label on the checked page." };
    }
  } catch {
    // Missing labels, timeouts and changed layout cannot establish absence.
  } finally {
    await page?.close().catch(() => {});
  }
  return { state: "inconclusive", detail: "Could not establish a unique replacement label on the intended page." };
}
