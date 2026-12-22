// brave/brave-core#42842 exposed this setting. #42889 changed its default
// back to off, leaving the feature available. Use a fresh disposable profile.
// This checks the switch only. Moving a pin across windows is a separate test.
const APPEARANCE = "chrome://settings/appearance";
const PREF = "brave.tabs.shared_pinned_tab";

async function readSwitch(setting) {
  const toggle = setting.locator("cr-toggle");
  await toggle.waitFor({ state: "visible" });
  const checked = await setting.evaluate((row, key) => {
    const control = row.shadowRoot?.querySelector("cr-toggle");
    if (!control?.getAttribute("aria-label")?.trim() || row.disabled || control.disabled
      || row.pref?.key !== key || row.pref.value !== control.checked || row.checked !== control.checked) return null;
    return control.checked;
  }, PREF);
  if (typeof checked !== "boolean") throw new Error("Unconfirmed switch state");
  return checked;
}

async function toggleAndReload(page, setting, expected) {
  await setting.locator("cr-toggle").click();
  if (await readSwitch(setting) !== expected) throw new Error("Switch did not change");
  await page.reload({ waitUntil: "domcontentloaded" });
  if (page.url() !== APPEARANCE || await readSwitch(setting) !== expected) throw new Error("Change did not persist");
}

export async function probePinnedTabs(context) {
  let page;
  let step = "open the Tabs section of Appearance settings";
  try {
    page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto(APPEARANCE, { waitUntil: "domcontentloaded" });
    if (page.url() !== APPEARANCE) throw new Error("Unexpected settings page");
    const tabs = page.locator("settings-brave-appearance-tabs");
    const setting = tabs.locator(`settings-toggle-button[pref-key="${PREF}"]`);
    // Require a working sibling control and a disabled feature gate before
    // reporting absence. A renamed selector or unloaded page is inconclusive.
    await tabs.locator('settings-toggle-button[pref-key="brave.tabs.middle_click_close_tab_enabled"] cr-toggle')
      .waitFor({ state: "visible" });
    const gate = await tabs.evaluate((el) => el.isSharedPinnedTabsEnabled_?.());
    if (gate === false && await setting.count() === 0) {
      return { state: "absent", detail: "The Tabs section loaded with sharing disabled by the feature flag and no Shared pinned tabs switch." };
    }
    step = "confirm the initial Shared pinned tabs switch value";
    const enabled = await readSwitch(setting);
    step = "confirm the changed Shared pinned tabs value after reloading Settings";
    await toggleAndReload(page, setting, !enabled);
    step = "restore and confirm the initial Shared pinned tabs value after reloading Settings";
    await toggleAndReload(page, setting, enabled);
    return {
      state: "present", enabled,
      detail: `Shared pinned tabs started ${enabled ? "on" : "off"}. The switch retained both changes after reloading Settings. Cross-window sharing was not tested.`,
    };
  } catch {
    return { state: "inconclusive", detail: `Could not ${step}.` };
  } finally {
    await page?.close().catch(() => {});
  }
}
