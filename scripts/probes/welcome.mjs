// brave/brave-core#42532 moved the new first-run UI from welcome-new to
// the ordinary Welcome URL. Never click an onboarding or default-browser action.
const WELCOME = "chrome://welcome/";

export async function probeWelcome(context) {
  let page;
  try {
    page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto(WELCOME, { waitUntil: "domcontentloaded" });
    await page.locator("leo-button:visible").first().waitFor();
    if (page.url() !== WELCOME) throw new Error("Unexpected Welcome URL");

    const updated = page.locator('script[type="module"][src="/brave_welcome_page.bundle.js"]');
    if (await updated.count() !== 1) {
      // A different bundle alone might be a rename. Require positive evidence
      // from the previous controller and its rendered action before reporting absence.
      const legacy = await page.locator("leo-button:visible").evaluateAll((buttons) => {
        const data = window.loadTimeData;
        return data?.valueExists("isDefaultBrowserDisabledByPolicy")
          && ["braveWelcomeNextButtonLabel", "braveWelcomeSetDefaultButtonLabel"].some((key) =>
            data.valueExists(key) && buttons.some((b) => b.innerText.trim() === data.getString(key)));
      });
      if (legacy) return { state: "absent", detail: "Welcome showed the previous onboarding controller and its action." };
      throw new Error("Unrecognized Welcome page");
    }

    const step = page.locator('#root [data-step="welcome"] .welcome-container .step-view');
    const heading = step.getByRole("heading", { level: 1 });
    await heading.waitFor();
    const copy = step.locator(".step-text p:visible");
    const footer = step.locator("footer .forward");
    const count = await footer.getByRole("button").count();
    if (count !== 1 && count !== 2) throw new Error("Unexpected Welcome actions");
    // Welcome offers a single Continue action if Brave is already the default
    // browser or the operating system or a policy prevents setting it here.
    const [title, description, ...labels] = await page.evaluate((count) => {
      const text = (key) => window.loadTimeData.getString("WELCOME_PAGE_" + key);
      const kind = count === 2 ? "DEFAULT_BROWSER_STEP" : "WELCOME_STEP";
      const keys = count === 2 ? ["MAYBE_LATER", "SET_AS_DEFAULT"] : ["CONTINUE"];
      return [text(kind + "_TITLE"), text(kind + "_TEXT"), ...keys.map((key) => text(key + "_BUTTON_LABEL"))];
    }, count);
    if (!title || !description || (await heading.innerText()).trim() !== title
      || (await copy.innerText()).trim() !== description) throw new Error("Incomplete Welcome text");
    for (const name of labels) {
      const action = footer.getByRole("button", { name, exact: true });
      if (!name || !await action.isVisible() || !await action.isEnabled()) throw new Error("Missing Welcome action");
    }
    return { state: "present", detail: "The regular Welcome URL rendered the new first screen with its heading, description and matching actions." };
  } catch {
    return { state: "inconclusive", detail: "Could not identify a complete first screen at the regular Welcome URL." };
  } finally {
    await page?.close().catch(() => {});
  }
}
