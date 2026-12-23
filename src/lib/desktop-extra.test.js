import { desktopProbes, sidebarMatches, sidebarDiagnostic } from "../../scripts/probes/desktop-extra.mjs";
import { recipeFor } from "./test-plan.js";

const list = "++++id=148 unknown class_name=SidebarItemsContentsView offset_container_id=149 (0, 0)-(36, 164)";
const item = (name, i) => "++++++id=" + (172 + i) + " button FOCUSABLE class_name=SidebarItemView name="
  + name + " name_from=attribute offset_container_id=148 (0, " + (4 + 32 * i) + ")-(36, 28) action=press";
const names = ["Leo AI", "Brave Talk", "Brave Wallet", "Bookmarks", "Reading List"];
const tree = (entries) => [list, ...entries.map(item), "++++id=150 button class_name=SidebarItemsArrowView"].join("\n");

test("fresh native sidebar order accepts the optional playlist but excludes News", () => {
  expect(sidebarMatches(tree(names))).toBe(true);
  expect(sidebarMatches(tree(names).replace("Reading List", "Reading list"))).toBe(true);
  expect(sidebarMatches("++id=234 staticText name=" + tree(names).split("\n").join(" "))).toBe(false);
  expect(sidebarMatches(tree([...names, "Playlist"]))).toBe(true);
  expect(sidebarMatches(tree([...names, "Brave News"]))).toBe(false);
  expect(sidebarMatches(tree([...names].reverse()))).toBe(false);
});

test("flattened deep controls still need an exact native parent and labels", () => {
  const flat = tree(names).replace(/^\++/gm, "+".repeat(22));
  expect(sidebarMatches(flat)).toBe(true);
  expect(sidebarMatches(flat.replace("offset_container_id=148", "offset_container_id=112"))).toBe(false);
  expect(sidebarMatches(flat.replaceAll("offset_container_id=148", ""))).toBe(false);
  expect(sidebarMatches(flat.replace("Brave Wallet", "Brave Wallet Settings"))).toBe(false);
});

test("native names can precede bounds and diagnostics never repeat arbitrary names", () => {
  const linux = tree(names).replaceAll(" name_from=attribute offset_container_id=148", "");
  expect(sidebarMatches(linux)).toBe(true);
  const diagnostic = sidebarDiagnostic(linux.replace("Leo AI", "Private page title").repeat(4));
  expect(diagnostic).toContain("Brave Talk 36x28");
  expect(diagnostic).not.toContain("Private");
  expect(diagnostic.split(", ").length).toBeLessThanOrEqual(13);
});

test.each([
  ["button FOCUSABLE", "button INVISIBLE"],
  ["button FOCUSABLE", "button FOCUSABLE restriction=disabled"],
  ["class_name=SidebarItemView", "class_name=AIChatButton"],
  ["action=press", "action=open"],
  ["-(36, 28)", "-(0, 0)"],
  ["++++++id=172", "++++id=172"],
])("reject unrelated, unavailable or hidden sidebar controls %s", (from, to) => {
  expect(sidebarMatches(tree(names).replace(from, to))).toBe(false);
});

function browser({ enabled = true, panel = "parsed", promo = "parsed", wrongButton = false } = {}) {
  return {
    newPage: async () => {
      let url;
      let listener;
      return {
        locator: () => ({ waitFor: async () => {}, inputValue: async () => enabled ? "Enabled" : "Default (Disabled)" }),
        goto: async (target) => {
          url = target;
          if (url.startsWith("chrome://flags/")) return;
          const name = url === "chrome://email-aliases.panel/" ? "panel" : "promo";
          const status = name === "panel" ? panel : promo;
          if (status === "rejected") throw new Error("net::ERR_INVALID_URL at " + target);
          if (status === "timeout") throw new Error("Navigation timeout");
          if (status === "parsed") listener({ url: target + "email_aliases_" + name + ".bundle.js" });
          if (status === "wrong") listener({ url: "chrome://settings/email_aliases_" + name + ".bundle.js" });
        },
        url: () => url,
        getByRole: (role) => ({ waitFor: async () => {
          if (role === "button" && wrongButton) throw new Error("Missing action");
        } }),
        close: async () => {},
        session: { on: (_, fn) => { listener = fn; }, send: async () => {}, detach: async () => {} },
      };
    },
    newCDPSession: async (page) => page.session,
  };
}

test.each([
  [{}, "present"],
  [{ panel: "missing" }, "inconclusive"],
  [{ promo: "wrong" }, "inconclusive"],
  [{ wrongButton: true }, "inconclusive"],
  [{ enabled: false, panel: "rejected", promo: "rejected" }, "absent"],
  [{ enabled: false, panel: "rejected", promo: "timeout" }, "inconclusive"],
  [{ panel: "rejected", promo: "rejected" }, "inconclusive"],
  [{ enabled: false }, "inconclusive"],
])("require two matching popup resources or two explicitly disabled routes %j", async (options, expected) => {
  expect((await desktopProbes["alias-resources"](browser(options))).state).toBe(expected);
});

test.each([
  ["[Sidebar] Decouple SidebarService from the features it shows", "browser/ui/sidebar/profile_built_in_item_provider.cc", "sidebar-defaults"],
  ["Moved Email aliases popup resource from settings.", "browser/ui/webui/email_aliases/email_aliases_panel_ui.cc", "alias-resources"],
])("desktop probe needs an explicit matching path and intent for %s", (title, path, id) => {
  expect(recipeFor({ title, file_paths: [path] })?.id).toBe(id);
  expect(recipeFor({ title, file_paths: ["browser/other.cc"] })).toBeNull();
  expect(recipeFor({ title: "Revert " + title, file_paths: [path] })).toBeNull();
});
