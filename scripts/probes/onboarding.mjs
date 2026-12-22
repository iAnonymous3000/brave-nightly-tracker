import { lstat, mkdir, readdir, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

const WELCOME = "chrome://welcome/";
const GET_STARTED = "chrome://settings/getStarted";
const PROMO = "chrome://email-aliases.promo/";
const unknown = (detail) => ({ state: "inconclusive", detail });

// Linux Brave discovers Chrome through $HOME/.config/google-chrome. Only
// create the two markers in a fresh disposable HOME before launching Brave.
export async function seedImportSource(folder) {
  const roots = [tmpdir(), process.env.RUNNER_TEMP].filter(Boolean);
  if (process.platform !== "linux" || !/^nightly-check-[A-Za-z0-9]{6}$/.test(basename(folder))
    || !(await lstat(folder)).isDirectory()
    || !(await Promise.all(roots.map((path) => realpath(path)))).includes(dirname(await realpath(folder)))
    || (await readdir(folder)).length) {
    throw new Error("Import check requires a new empty Linux test home.");
  }
  const config = join(folder, ".config");
  const chrome = join(config, "google-chrome");
  const profile = join(chrome, "Default");
  for (const path of [config, chrome, profile]) await mkdir(path, { mode: 0o700 });
  const options = { flag: "wx", mode: 0o600 };
  const state = { profile: { info_cache: { Default: { name: "Empty test source" } } } };
  await writeFile(join(chrome, "Local State"), JSON.stringify(state), options);
  await writeFile(join(profile, "Bookmarks"), JSON.stringify({ version: 1, roots: {} }), options);
}

// #42618. The import step is skipped entirely without an eligible source.
// Stop at the chooser. Never select a profile or start an import.
export async function probeWelcomeImport(context, spec) {
  if (typeof spec?.expected !== "string" || !spec.expected.trim()
    || typeof spec.previous !== "string" || !spec.previous.trim() || spec.expected === spec.previous) {
    return unknown("A distinct pair of candidate headings is required.");
  }
  let page;
  try {
    page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto(WELCOME);
    if (page.url() !== WELCOME) return unknown("Welcome redirected.");
    const forward = page.locator('[data-step="welcome"] footer .forward');
    await forward.getByRole("button", { name: /^(Maybe later|Continue)$/ }).click();
    const step = page.locator('[data-step="import"] .step-view');
    await step.locator(".options").getByRole("button", { name: "Google Chrome", exact: true }).waitFor();
    const title = step.getByRole("heading", { level: 1 });
    await title.waitFor({ state: "visible" });
    const heading = await title.innerText();
    if (page.url() !== WELCOME) return unknown("Welcome redirected.");
    if (heading === spec.expected) {
      return { state: "present", detail: "Welcome showed the revised import heading with an empty Chrome source. No data was imported." };
    }
    if (heading === spec.previous) {
      return { state: "absent", detail: "Welcome showed the previous import heading." };
    }
    return unknown("The import chooser had a different heading.");
  } catch {
    return unknown("Could not verify the Welcome import chooser and its heading.");
  } finally {
    await page?.close().catch(() => {});
  }
}

// #42591. Verify the two sections start visible and search hides exactly the
// nonmatching parent in both directions. Never navigate into account setup.
export async function probeAccountSearch(context) {
  let page;
  try {
    page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto(GET_STARTED, { waitUntil: "domcontentloaded" });
    const index = page.locator("settings-getting-started-page-index");
    const profile = index.locator("brave-settings-getting-started#parent");
    const account = index.locator("settings-brave-account-section#braveAccountSection");
    const link = profile.getByRole("link", { name: /Profile name and icon/ });
    await link.waitFor();
    if (page.url() !== GET_STARTED) return unknown("Get started redirected.");
    const enabled = await index.evaluate((element) => element.isBraveAccountEnabled_);
    if (enabled === false && await account.count() === 0 && await index.locator("#braveAccount").count() === 0) {
      return { state: "absent", detail: "Get started showed profile settings with the account section disabled." };
    }
    const loggedOut = account.locator("brave-account-logged-out-row");
    await loggedOut.waitFor();
    if (!enabled || await index.locator('#braveAccount[data-parent-view-id="braveAccountSection"]').count() !== 1) {
      return unknown("Could not confirm the separate account view.");
    }
    const search = page.getByRole("searchbox", { name: "Search settings" });
    await search.fill("Brave account");
    await index.locator("#parent[hidden-by-search]").waitFor({ state: "attached" });
    if (!await loggedOut.isVisible() || await profile.isVisible()) return unknown("Account search was ambiguous.");
    await search.fill("Profile name and icon");
    await index.locator("#braveAccountSection[hidden-by-search]").waitFor({ state: "attached" });
    await link.waitFor();
    if (await account.isVisible()) return unknown("Profile search still showed the account section.");
    return { state: "present", detail: "Searching for Brave account and Profile name and icon showed their Get started sections separately." };
  } catch {
    return unknown("Could not verify independent account and profile search results.");
  } finally {
    await page?.close().catch(() => {});
  }
}

// #42554. This directly opens the promo WebUI. It cannot prove automatic
// promotion, account functionality, or which resource pack served the UI.
export async function probeAliasPromo(context) {
  let page;
  try {
    page = await context.newPage();
    page.setDefaultTimeout(8_000);
    await page.goto("chrome://flags/#brave-email-aliases", { waitUntil: "domcontentloaded" });
    const flag = page.locator('flags-experiment#brave-email-aliases select[data-internal-name="brave-email-aliases"]');
    await flag.waitFor();
    const choice = await flag.inputValue();
    try {
      await page.goto(PROMO, { waitUntil: "domcontentloaded" });
    } catch (error) {
      if (["Disabled", "Default (Disabled)"].includes(choice)
        && error?.message?.includes("net::ERR_INVALID_URL at " + PROMO)) {
        return { state: "absent", detail: "Email aliases was disabled and Brave rejected the promo URL." };
      }
      return unknown("Could not load the email aliases promo.");
    }
    if (page.url() !== PROMO) return unknown("The email aliases promo redirected.");
    const promo = page.locator("#mountPoint");
    await promo.getByRole("heading", { name: "Email aliases", exact: true }).waitFor();
    await promo.getByText("Everyday Mart", { exact: true }).waitFor();
    await promo.getByRole("img", { name: "The Daily Chronicle" }).waitFor();
    await promo.getByText("youremail@example.com", { exact: true }).waitFor();
    await promo.getByRole("button", { name: "Get started", exact: true }).waitFor();
    const illustration = await promo.locator("img:visible").evaluateAll((images) =>
      images.length === 2 && images.every((img) => img.complete && img.naturalWidth && img.naturalHeight));
    if (!illustration) return unknown("The alias illustration did not fully render.");
    return { state: "present", detail: "The internal promo displayed the redesigned example cards, forwarding illustration and Get started action." };
  } catch {
    return unknown("Could not verify the redesigned email aliases promo.");
  } finally {
    await page?.close().catch(() => {});
  }
}
