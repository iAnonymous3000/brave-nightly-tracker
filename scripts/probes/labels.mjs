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

const settings = {
  "appearance-switch": "chrome://settings/appearance",
  "content-switch": "chrome://settings/braveContent",
  "get-started-switch": "chrome://settings/getStarted",
};

export async function probeNamedSwitch(context, spec) {
  const url = settings[spec.action];
  let page;
  try {
    if (!url || !spec.expected) throw new Error("Unknown settings view");
    page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const controls = page.locator("settings-toggle-button:visible");
    await controls.first().waitFor({ state: "visible", timeout: 4000 });
    const matches = await controls.evaluateAll((rows, expected) => rows.flatMap((row) => {
      // Chromium's cr-toggle uses ElementInternals. Require agreement with
      // its host and preference, including a nonempty visible label.
      const toggle = row.shadowRoot?.querySelector("cr-toggle");
      if (toggle?.ariaLabel !== expected) return [];
      const label = row.shadowRoot.querySelector("#labelWrapper > div:first-child");
      const visible = (el) => el?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
      return [visible(toggle) && visible(label) && label.innerText.trim() === expected
        && !row.disabled && !toggle.disabled && row.pref?.value === toggle.checked
        && row.checked === toggle.checked ? toggle.checked : null];
    }), spec.expected);
    if (page.url() === url && matches.length === 1 && typeof matches[0] === "boolean") {
      return { state: "present", enabled: matches[0], detail: "Read the single matching enabled Settings switch." };
    }
  } catch {
    // An ambiguous, disabled, missing or hidden setting is insufficient.
  } finally {
    await page?.close().catch(() => {});
  }
  return { state: "inconclusive", detail: "The named switch could not be verified." };
}

export async function probeFlagEntry(context, spec) {
  let page;
  try {
    page = await context.newPage();
    await page.goto("chrome://flags/", { waitUntil: "domcontentloaded" });
    const controls = page.locator("flags-experiment select[data-internal-name]");
    await controls.first().waitFor({ state: "attached", timeout: 5000 });
    const entries = await controls.evaluateAll((elements, expected) => elements
      .filter((element) => element.dataset.internalName === expected)
      .map((element) => !element.disabled && element.checkVisibility({ checkVisibilityCSS: true })
        && element.getBoundingClientRect().width > 0 && /^Default\b/.test(element.value)), spec.expected);
    if (page.url() === "chrome://flags/" && entries.length === 1 && entries[0]) {
      return { state: "present", detail: "The exact experiment has a visible, usable selector at its default." };
    }
  } catch {
    // No entry, a disabled control and an incomplete render are all inconclusive.
  } finally {
    await page?.close().catch(() => {});
  }
  return { state: "inconclusive", detail: "Could not establish a unique, selectable flag entry." };
}
