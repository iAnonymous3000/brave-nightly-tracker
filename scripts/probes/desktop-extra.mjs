import { tabCycleReset } from "./desktop-cycle.mjs";
import { newsSuggestions, recapSharing } from "./desktop-content.mjs";

const unknown = (detail) => ({ state: "inconclusive", detail });
const expected = ["Leo AI", "Brave Talk", "Brave Wallet", "Bookmarks", "Reading List"];

// Linux can omit name_from and offset_container_id. Accept a bounded
// attribute or a bounds tuple as the end of an accessible name.
function accessibleName(row) {
  return [...expected, "Playlist", "Brave News", "News", "Leo", "Wallet", "Talk"].find((name) =>
    new RegExp("\\bname=" + name.replace("List", "[Ll]ist") + "(?=\\s+(?:[\\w-]+=|[A-Z_]{3,}\\b|\\(|$)|$)").test(row));
}

function identifier(row, attr) {
  return row.match(new RegExp("\\b" + attr + "=(-?\\d{1,12})\\b"))?.[1];
}

// Never emit raw native tree text. Other controls can contain page titles.
export function sidebarDiagnostic(tree) {
  // A refresh on Linux can include prior trees as text in the diagnostic
  // page itself. Ignore those nested text nodes and their embedded labels.
  const rows = tree.split("\n").filter((row) => !/\bname=.*\bclass_name=Sidebar/.test(row));
  const entries = [];
  for (const row of rows) {
    const kind = row.match(/\bclass_name=(SidebarItemsContentsView|SidebarControlView|SidebarItemView|SidebarItemAddButton|SidebarContainerView|SidePanelButton)\b/)?.[1];
    if (!kind) continue;
    const name = accessibleName(row);
    const label = name ?? "?";
    const attributes = [...row.matchAll(/\b([a-z_]+)=/g)].map((m) => m[1]).filter((key) =>
      ["name", "name_from", "description", "tooltip", "offset_container_id"].includes(key));
    const hints = [...expected, "Playlist", "News", "Leo", "Wallet", "Talk"].filter((word) => row.includes(word));
    const size = row.match(/-\((\d{1,5}),\s*(\d{1,5})\)/);
    const states = ["button", "FOCUSABLE", "INVISIBLE", "action=press", "restriction=disabled"]
      .filter((state) => row.includes(state));
    const indent = row.match(/^\+*/)[0].length;
    entries.push([indent, kind, label, size ? size[1] + "x" + size[2] : "?", ...states,
      identifier(row, "id"), identifier(row, "offset_container_id"), attributes.join("/"), hints.join("/")].join(" "));
    if (entries.length === 12) break;
  }
  return rows.length + " rows, " + (entries.join(", ") || "no sidebar controls");
}

// Adapt #42829's ProfileBuiltInItemProviderTest.DefaultOrder to visible
// native controls. Never accept the separate Leo and Wallet toolbar icons.
export function sidebarMatches(tree) {
  // A refresh on Linux can include prior trees as text in the diagnostic
  // page itself. Ignore those nested text nodes and their embedded labels.
  const rows = tree.split("\n").filter((row) => !/\bname=.*\bclass_name=Sidebar/.test(row));
  const containers = rows.filter((row) => /\bclass_name=SidebarItemsContentsView\b/.test(row));
  if (containers.length !== 1 || containers[0].includes("INVISIBLE")) return false;
  const index = rows.indexOf(containers[0]);
  const depth = (line) => line.match(/^\+*/)[0].length;
  const level = depth(containers[0]);
  const names = [];
  const container = identifier(containers[0], "id");
  for (const [i, row] of rows.entries()) {
    if (!/\bclass_name=SidebarItemView\b/.test(row)) continue;
    // Linux can cap the indentation of deep native controls. Require
    // explicit parent identity there, or an unambiguous nested tree.
    if (i <= index) return false;
    const parent = identifier(row, "offset_container_id");
    if (parent && parent !== container) return false;
    const nested = rows.slice(index + 1, i + 1).every((line) => depth(line) > level);
    if (!nested && !(level === 22 && depth(row) === 22 && parent && parent === container)) return false;
    if (!/\bbutton\b/.test(row) || !/\bFOCUSABLE\b/.test(row)
      || /INVISIBLE|restriction=disabled/.test(row) || !/\baction=press\b/.test(row)
      || !/-\([1-9]\d*,\s*[1-9]\d*\)/.test(row)) return false;
    names.push(accessibleName(row));
  }
  return expected.every((name, i) => name === names[i])
    && (names.length === 5 || (names.length === 6 && names[5] === "Playlist"));
}

async function sidebarDefaults(context) {
  let page;
  try {
    page = await context.newPage();
    await page.goto("chrome://accessibility/", { waitUntil: "domcontentloaded" });
    if (page.url() !== "chrome://accessibility/") return unknown("Accessibility page redirected.");
    if (process.platform === "linux") {
      const native = page.locator("input#native");
      if (!await native.isChecked() && await native.isEnabled()) await native.check();
      if (!await native.isChecked()) return unknown("Native accessibility support is unavailable.");
    }
    const refresh = page.locator('button[id^="browser_"][id$="-showOrRefreshTree"]');
    const output = page.locator('pre[id^="browser_"][id$="-tree"]');
    let tree, initial;
    for (const delay of [0, 400, 900]) {
      if (delay) await page.waitForTimeout(delay);
      const previous = delay ? await output.elementHandle() : null;
      try {
        await refresh.click();
        if (previous) await page.waitForFunction((node) => !node.isConnected, previous, { timeout: 1800 });
      } finally {
        await previous?.dispose();
      }
      tree = await output.innerText();
      if (!initial) initial = sidebarDiagnostic(tree);
      if (sidebarMatches(tree)) {
        return { state: "present", detail: "Verified the built-in sidebar sequence without a News entry on the fresh profile." };
      }
    }
    return unknown("Unconfirmed native sidebar. Initial " + initial + " Last " + sidebarDiagnostic(tree));
  } catch {
    return unknown("The native sidebar was unavailable.");
  } finally {
    await page?.close().catch(() => {});
  }
}

// #42565 moved both bundles. A valid HTML shell with a missing script
// would otherwise pass. Record only whether each exact script parsed.
async function popup(context, name, disabled) {
  const url = "chrome://email-aliases." + name + "/";
  const bundle = url + "email_aliases_" + name + ".bundle.js";
  const page = await context.newPage();
  let session;
  try {
    let parsed = false;
    session = await context.newCDPSession(page);
    session.on("Debugger.scriptParsed", (event) => {
      if (event.url === bundle) parsed = true;
    });
    await session.send("Debugger.enable");
    try {
      await page.goto(url, { waitUntil: "load" });
    } catch (error) {
      if (disabled && error.message.includes("net::ERR_INVALID_URL at " + url)) return "absent";
      throw error;
    }
    if (page.url() !== url || !parsed || disabled) return "inconclusive";
    if (name === "promo") {
      await page.getByRole("heading", { name: "Email aliases", exact: true }).waitFor();
      await page.getByRole("button", { name: "Get started", exact: true }).waitFor();
    }
    return "present";
  } finally {
    await session?.detach().catch(() => {});
    await page.close().catch(() => {});
  }
}

async function aliasResources(context) {
  let page;
  try {
    page = await context.newPage();
    await page.goto("chrome://flags/#brave-email-aliases", { waitUntil: "domcontentloaded" });
    const flag = page.locator('flags-experiment#brave-email-aliases select[data-internal-name="brave-email-aliases"]');
    await flag.waitFor();
    const choice = await flag.inputValue();
    const disabled = ["Default (Disabled)", "Disabled"].includes(choice);
    const panel = await popup(context, "panel", disabled);
    const promo = await popup(context, "promo", disabled);
    if (panel === "present" && promo === "present") {
      return { state: "present", detail: "Both popup scripts parsed, and the promo showed its heading and Get started button." };
    }
    if (panel === "absent" && promo === "absent") {
      return { state: "absent", detail: "Both internal popup URLs were rejected while Email aliases was disabled." };
    }
    return unknown("The two popup resources did not establish a consistent result.");
  } catch {
    return unknown("Could not verify both email aliases popup resources.");
  } finally {
    await page?.close().catch(() => {});
  }
}

export const desktopProbes = {
  "tab-cycle-reset": tabCycleReset,
  "recap-sharing": recapSharing,
  "news-suggestions": newsSuggestions,
  "alias-resources": aliasResources,
  "sidebar-defaults": sidebarDefaults,
};
