// Run on the isolated, network-blocked desktop profile only. Never submit a
// message, accept Leo terms, use the OS clipboard or attach a file from disk.
const LEO = "chrome://leo-ai/";
const inconclusive = (detail) => ({ state: "inconclusive", detail });

async function withLeo(context, check) {
  let page;
  try {
    page = await context.newPage();
    page.setDefaultTimeout(6_000);
    await page.goto(LEO, { waitUntil: "domcontentloaded" });
    const input = page.getByTestId("standalone-main").getByTestId("leo-input");
    await input.waitFor({ state: "visible" });
    if (page.url() !== LEO || !await input.isEditable() || await input.innerText()) {
      return inconclusive("The empty full-page Leo composer was unavailable.");
    }
    return await check(page, input);
  } catch {
    return inconclusive("The expected Leo controls or their response could not be confirmed.");
  } finally {
    await page?.close().catch(() => {});
  }
}

// #42517. Wait through the sidebar animation, then verify the actual widths
// and the frame beside the sidebar, both before and after using the toggle.
function hasSidebarLayout(collapsed) {
  const main = document.querySelector('[data-testid="standalone-main"]');
  const side = document.querySelector('[data-testid="full-page"] aside');
  const rail = document.querySelector('[data-testid="collapsed-sidebar"]');
  if (!main || !side || innerWidth <= 1024) return false;
  const frame = main.parentElement;
  const css = getComputedStyle(frame);
  const width = collapsed ? 52 : 320;
  return css.borderLeftWidth === "1px" && css.borderTopLeftRadius === "8px"
    && frame.getBoundingClientRect().left === width
    && (collapsed
      ? rail?.getBoundingClientRect().width === width && side.getBoundingClientRect().width === 0
      : !rail && side.getBoundingClientRect().width === width);
}

export async function probeLeoLayout(context) {
  return withLeo(context, async (page) => {
    const toggle = page.getByTestId("standalone-main").getByTestId("toggle-sidebar-button");
    await page.waitForFunction(hasSidebarLayout, false);
    await toggle.click();
    await page.waitForFunction(hasSidebarLayout, true);
    await toggle.click();
    await page.waitForFunction(hasSidebarLayout, false);
    return { state: "present", detail: "Leo’s full-page sidebar collapsed from 320 px to a 52 px rail and reopened beside the bordered conversation." };
  });
}

// #42855. Simulate the input event after a paste without reading or replacing
// the user's clipboard. Confirm the app consumed the edit via the Send state.
function pasteTrigger(editor, character) {
  editor.textContent = character;
  window.getSelection().collapse(editor.firstChild, character.length);
  editor.dispatchEvent(new InputEvent("input", {
    inputType: "insertFromPaste", data: character, bubbles: true, composed: true,
  }));
}

async function exerciseTrigger(page, input, text, expected, paste = false) {
  await input.fill("");
  await input.focus();
  const menu = page.getByRole("menu");
  await menu.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.querySelector('[data-testid="leo-submit-button"]')?.disabled === true);
  if (paste) await input.evaluate(pasteTrigger, text);
  else await input.pressSequentially(text);
  await page.waitForFunction(() => document.querySelector('[data-testid="leo-submit-button"]')?.disabled === false);
  if (await input.innerText() !== text) throw new Error("Editor content mismatch");
  if (expected) {
    await expected.waitFor({ state: "visible" });
    await input.press("Escape");
    return true;
  }
  // Check the same menu during the interval in which an unwanted trigger
  // could appear. Only a timeout counts as a negative result.
  try {
    await menu.waitFor({ state: "visible", timeout: 500 });
    return false;
  } catch (error) {
    if (error.name !== "TimeoutError") throw error;
    return await input.innerText() === text && await menu.count() === 0;
  }
}

export async function probeLeoTriggers(context) {
  let tab;
  try {
    // The @ menu needs at least one eligible tab. Fulfill this reserved
    // address locally, and never select the tab as conversation context.
    tab = await context.newPage();
    const url = "https://leo-check.invalid/";
    await tab.route(url, (route) => route.fulfill({
      contentType: "text/html", body: "<!doctype html><title>Offline Leo fixture</title>",
    }));
    await tab.goto(url);
    return await withLeo(context, async (page, input) => {
      const attachments = page.getByRole("menuitem", { name: "Offline Leo fixture", exact: true });
      const tools = page.getByTestId("tools-menu-item-Explain");
      for (const [char, item] of [["@", attachments], ["/", tools]]) {
        await exerciseTrigger(page, input, char, item);
        if (!await exerciseTrigger(page, input, "word" + char, null)
          || !await exerciseTrigger(page, input, char, null, true)) {
          return inconclusive("Leo did not keep the menu closed for a non-trigger edit.");
        }
        await exerciseTrigger(page, input, char, item);
      }
      return { state: "present", detail: "Typed @ and / opened Leo’s tab and tool menus. Mid-word and simulated pasted triggers kept them closed." };
    });
  } catch {
    return inconclusive("Could not create the local Leo tab fixture.");
  } finally {
    await tab?.close().catch(() => {});
  }
}

// #42821. Drive Leo's local file paste handler with in-memory bytes. The
// attachment chip and the file-read error are independent success controls.
function pasteCsv(editor, { name, content }) {
  const data = new DataTransfer();
  data.items.add(new File([content], name, { type: "text/csv" }));
  editor.dispatchEvent(new ClipboardEvent("paste", {
    clipboardData: data, bubbles: true, cancelable: true,
  }));
}

export async function probeLeoFiles(context) {
  return withLeo(context, checkLeoAttachments);
}

// The Android emulator observes the same composer in its only existing tab.
// Cover the CSV positive and invalid binary cases from the upstream browser
// tests. These visible outcomes do not prove the exact extracted text.
export async function checkLeoAttachments(page, input) {
  const good = page.getByText("sample.csv", { exact: true });
  const bad = page.getByText("binary.csv", { exact: true });
  const error = page.getByText("Some files could not be read and were not attached", { exact: true });
  await input.evaluate(pasteCsv, { name: "sample.csv", content: "a,b\n1,2" });
  await good.waitFor({ state: "visible" });
  if (await error.isVisible()) return inconclusive("Leo reported an error on the text CSV.");
  await input.evaluate(pasteCsv, { name: "binary.csv", content: "a,\0b" });
  await error.waitFor({ state: "visible" });
  if (!await good.isVisible() || await bad.isVisible() || await input.innerText()) {
    return inconclusive("The two CSV attachment outcomes did not match the expected controls.");
  }
  return { state: "present", detail: "An in-memory text CSV appeared as an unsent attachment. Leo rejected a CSV containing a binary byte." };
}

// #42465 uses native Views outside the page DOM. Read the browser's own
// accessibility tree. A hidden toolbar copy or an entry in flags does not
// establish the presence of a usable button on the horizontal tab strip.
function workspaceButtonState(tree) {
  const rows = tree.split("\n");
  const strips = rows.filter((line) => /\bclass_name=BraveHorizontalTabStripRegionView\b/.test(line)
    && !line.includes("INVISIBLE"));
  const strip = strips[0]?.match(/\bid=(\d+)\b/)?.[1];
  // Window decoration and root view classes vary across desktop platforms.
  // Bind both actual controls to one horizontal strip in the browser tree.
  if (!strip || strips.length !== 1) return "inconclusive";
  const actionable = (line) => {
    const parent = line.match(/\boffset_container_id=(\d+)\b/)?.[1];
    const indent = strips[0].match(/^\+*/)[0].length;
    const directChild = line.match(/^\+*/)[0].length === indent + 2
      && rows.slice(0, rows.indexOf(line)).findLast((row) => row.match(/^\+*/)[0].length <= indent) === strips[0];
    return (parent ? parent === strip : directChild)
      && /\bbutton\b/.test(line) && /\bFOCUSABLE\b/.test(line) && !/INVISIBLE|restriction=disabled/.test(line)
      && /\baction=press\b/.test(line) && /-\([1-9]\d*,\s*[1-9]\d*\)/.test(line);
  };
  if (!rows.some((line) => /\bclass_name=BraveNewTabButton\b/.test(line) && actionable(line))) return "inconclusive";
  const buttons = rows.filter((line) => /\bclass_name=WorkspacesTabStripButton\b/.test(line));
  if (!buttons.length) {
    return rows.some((line) => line.includes("name=Spaces ") && actionable(line)) ? "inconclusive" : "absent";
  }
  return buttons.some((line) => actionable(line) && line.includes("name=Spaces ")) ? "present" : "inconclusive";
}

// Only fixed class names, numeric geometry and state markers may leave the
// probe. Native trees can also contain page titles and addresses.
function workspaceDiagnostic(tree) {
  const rows = tree.split("\n");
  const matches = [];
  for (const row of rows) {
    const kind = row.match(/\bclass_name=(BraveHorizontalTabStripRegionView|BraveNewTabButton|WorkspacesTabStripButton|BraveBrowserRootView|NewTabButton)\b/)?.[1];
    if (!kind) continue;
    const id = row.match(/\bid=(-?\d{1,12})\b/)?.[1] ?? "?";
    const parent = row.match(/\boffset_container_id=(-?\d{1,12})\b/)?.[1] ?? "?";
    const size = row.match(/-\((\d{1,5}),\s*(\d{1,5})\)/);
    const states = ["button", "FOCUSABLE", "INVISIBLE", "action=press", "restriction=disabled"].filter((s) => row.includes(s));
    matches.push(`${kind}#${id}/${parent} ${size ? size[1] + "x" + size[2] : "?"} ${states.join(" ")}`);
    if (matches.length === 6) break;
  }
  return `${rows.length} rows, ${matches.join(", ") || "no known native controls"}`;
}

export async function probeWorkspaces(context) {
  let page;
  let stage = "open flag";
  try {
    page = await context.newPage();
    page.setDefaultTimeout(6_000);
    await page.goto("chrome://flags/#brave-workspace", { waitUntil: "domcontentloaded" });
    const flag = page.locator('flags-experiment#brave-workspace select[data-internal-name="brave-workspace"]');
    const choice = await flag.inputValue();
    stage = "open accessibility diagnostics";
    await page.goto("chrome://accessibility/", { waitUntil: "domcontentloaded" });
    // On Linux AXPlatformNodeAuraLinux::CreateAtkObject withholds the
    // descendants of the browser window unless kNativeAPIs is active.
    // Only the dedicated disposable diagnostic instance may enable this.
    if (process.platform === "linux") {
      stage = "confirm native accessibility support";
      const native = page.locator("input#native");
      if (!await native.isChecked() && await native.isEnabled()) await native.check();
      if (!await native.isChecked()) return inconclusive("Native accessibility support is unavailable.");
    }
    stage = "show native browser tree";
    const refresh = page.locator('button[id^="browser_"][id$="-showOrRefreshTree"]');
    const output = page.locator('pre[id^="browser_"][id$="-tree"]');
    await refresh.click();
    stage = "read native browser tree";
    let tree = await output.innerText();
    // Each refresh replaces the pre element. Wait for the old response
    // to detach so an in-flight update cannot be counted twice.
    for (const delay of [200, 500, 1000]) {
      if (tree.includes("class_name=BraveNewTabButton ")) break;
      stage = "refresh incomplete native browser tree";
      await page.waitForTimeout(delay);
      const old = await output.elementHandle();
      try {
        await refresh.click();
        await page.waitForFunction((node) => !node.isConnected, old, { timeout: 1500 });
      } finally {
        await old.dispose();
      }
      tree = await output.innerText();
    }
    const state = workspaceButtonState(tree);
    if (state === "present") return { state, detail: "The horizontal tab strip exposed a visible, focusable Spaces button with a press action." };
    if (state === "absent" && ["Default (Disabled)", "Disabled"].includes(choice)) {
      return { state, detail: "With Workspaces off, the horizontal tab strip exposed New Tab and no Spaces button." };
    }
    return inconclusive("Unconfirmed Spaces control. " + workspaceDiagnostic(tree));
  } catch {
    return inconclusive("Could not " + stage + ".");
  } finally {
    await page?.close().catch(() => {});
  }
}
