import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attributedShares } from "../../scripts/probes/desktop-content.mjs";
import { seedDesktopFixture } from "../../scripts/probes/desktop-fixtures.mjs";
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
  ["[TabCycling] Move MRU cycling state into TabCyclingController", "browser/ui/tabs/tab_cycling_controller.cc", "tab-cycle-reset"],
  ["[Brave Recap] Use attributed download link in share text", "browser/resources/brave_recap/components/share_slide.tsx", "recap-sharing"],
  ["[Brave News]: Remove Suggestions", "components/brave_news/browser/resources/customize/Discover.tsx", "news-suggestions"],
  ["[Sidebar] Decouple SidebarService from the features it shows", "browser/ui/sidebar/profile_built_in_item_provider.cc", "sidebar-defaults"],
  ["Moved Email aliases popup resource from settings.", "browser/ui/webui/email_aliases/email_aliases_panel_ui.cc", "alias-resources"],
])("desktop probe needs an explicit matching path and intent for %s", (title, path, id) => {
  expect(recipeFor({ title, file_paths: [path] })?.id).toBe(id);
  expect(recipeFor({ title, file_paths: ["browser/other.cc"] })).toBeNull();
  expect(recipeFor({ title: "Revert " + title, file_paths: [path] })).toBeNull();
});

test.each([
  ["recap-stats", { stats: { ads_blocked: "320", trackers_blocked: "40", bandwidth_saved_bytes: "5242880" } }],
  ["news-settings", { today: { opted_in: true, intro_dismissed: true }, new_tab_page: { show_brave_news: true } }],
])("seed %s only into a brand new profile", async (fixture, brave) => {
  const dir = await mkdtemp(join(tmpdir(), "nightly-fixture-"));
  try {
    const path = join(dir, "profile", "Default", "Preferences");
    await seedDesktopFixture(dir, "keyboard");
    await expect(readFile(path)).rejects.toMatchObject({ code: "ENOENT" });
    await seedDesktopFixture(dir, fixture);
    await expect(seedDesktopFixture(dir, fixture)).rejects.toMatchObject({ code: "EEXIST" });
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ brave });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function shareResult() {
  const text = encodeURIComponent("360 ads and trackers. Try it: https://brave.com/download/?mtm_campaign=recap-26&ref=REC026");
  return {
    links: ["https://x.com/intent/post?text=" + text, "https://www.reddit.com/r/brave_browser/submit?selftext=true&text=" + text],
    copies: [["image/png"], ["image/png"]],
  };
}

test("each intercepted button must generate the same attributed text and one image", () => {
  expect(attributedShares(shareResult())).toBe(true);
  for (const replacement of [
    (link) => link.replace("360", "1360"),
    (link) => link.replace("REC026", "REC027"),
    (link) => link.replace("recap-26", "recap-25"),
    (link) => link.replace("reddit.com", "example.org"),
    (link) => link + "&text=second",
    () => "invalid",
  ]) {
    const result = shareResult();
    result.links[1] = replacement(result.links[1]);
    expect(attributedShares(result)).toBe(false);
  }
  for (const copies of [[], [["image/png"]], [["image/png"], ["text/plain"]]]) {
    expect(attributedShares({ ...shareResult(), copies })).toBe(false);
  }
});

test.each([
  [false, "net::ERR_INVALID_URL at chrome://recap/", "absent"],
  [true, "net::ERR_INVALID_URL at chrome://recap/", "inconclusive"],
  [false, "Timeout", "inconclusive"],
])("share page disabled requires both negative signals %s %s", async (enabled, reason, expected) => {
  const page = {
    goto: async (url) => { if (url === "chrome://recap/") throw new Error(reason); },
    url: () => "chrome://newtab/",
    locator: () => ({ waitFor: async () => {} }),
    evaluate: async () => enabled,
    addInitScript: async () => {},
    close: async () => {},
  };
  const result = await desktopProbes["recap-sharing"]({ newPage: async () => page });
  expect(result.state).toBe(expected);
});

test("cycle reset cannot open pages or move focus outside private hosted Xvfb", async () => {
  vi.stubEnv("TRACKER_TAB_XVFB", "0");
  try {
    const context = { newPage: vi.fn(), browser: vi.fn() };
    expect(await desktopProbes["tab-cycle-reset"](context)).toMatchObject({ state: "inconclusive" });
    expect(context.newPage).not.toHaveBeenCalled();
    expect(context.browser).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

test.each([
  [null, "Channels", "present"],
  ["BRAVE_NEWS_SUGGESTIONS_TITLE", "Channels", "inconclusive"],
  ["BRAVE_NEWS_SUGGESTIONS_SUBTITLE", "Channels", "inconclusive"],
  ["BRAVE_NEWS_SOURCES_RECOMMENDATION", "Channels", "inconclusive"],
  [null, "Channels Suggestions", "inconclusive"],
])("require a working News panel and missing suggestion labels %s %s", async (extra, textContent, expected) => {
  const labels = {
    BRAVE_NEWS_DISCOVER_TITLE: "Discover",
    BRAVE_NEWS_BROWSE_CHANNELS_HEADER: "Channels",
    BRAVE_NEWS_POPULAR_TITLE: "Popular",
  };
  const visible = () => ({ waitFor: async () => {} });
  const panel = { getByRole: visible, getByText: visible, evaluate: (fn) => fn({ textContent }) };
  vi.stubGlobal("loadTimeData", {
    getString: (key) => labels[key],
    valueExists: (key) => key === extra || key in labels,
  });
  try {
    const context = {
      newPage: async () => ({
        goto: async () => {}, url: () => "chrome-untrusted://news/",
        locator: () => ({ click: async () => {} }), close: async () => {},
      }),
      waitForEvent: async () => ({ waitForURL: async () => {}, locator: () => panel, close: async () => {} }),
    };
    expect((await desktopProbes["news-suggestions"](context)).state).toBe(expected);
  } finally {
    vi.unstubAllGlobals();
  }
});
