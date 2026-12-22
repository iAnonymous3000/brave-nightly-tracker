import { recipeFor } from "./test-plan.js";
import { drawerLogo, storeOutcomes, webStore } from "../../scripts/android/extension-probes.mjs";

const control = { width: 392, device: 393, labels: "Add to Chrome|Remove from Chrome",
  ua: "Mozilla/5.0 (Linux; Android 10; K) Mobile" };
const candidate = { ...control, labels: "Add to Brave|Remove from Brave", ua: "Mozilla/5.0 (X11; Linux x86_64)" };

test("the simulated Web Store compares Android request identity and button text independently", () => {
  expect(storeOutcomes(control, control)).toEqual({ labels: "absent", ua: "absent" });
  expect(storeOutcomes(control, candidate)).toEqual({ labels: "present", ua: "present" });
  expect(storeOutcomes(control, { ...candidate, labels: "Add to Brave" })).toEqual({ labels: "inconclusive", ua: "present" });
  expect(storeOutcomes(control, { ...candidate, width: 980 })).toEqual({ labels: "present", ua: "inconclusive" });
  expect(storeOutcomes(control, { ...candidate, ua: "Unknown" })).toEqual({ labels: "present", ua: "inconclusive" });
  expect(storeOutcomes(candidate, candidate)).toEqual({});
});

test.each([
  ["[Android] Show the channel logo on brave://extensions", "chromium_src/chrome/browser/ui/webui/current_channel_logo.cc", "logo"],
  ['[Android] Relabel Chrome Web Store buttons as "Brave"', "browser/extensions/android/web_store_desktop_mode_tab_helper.cc", "store-labels"],
  ["Reland: [Android] Request desktop UA from Chrome Web Store when extensions are on", "browser/extensions/android/web_store_desktop_mode_tab_helper.cc", "store-ua"],
])("exact Android behavior and file match required for %s", (title, path, action) => {
  expect(recipeFor({ title, file_paths: [path] })).toMatchObject({
    id: "android-extension-" + action, platform: "Android", flagId: "brave-android-extensions",
  });
  expect(recipeFor({ title, file_paths: ["another.cc"] })).toBeNull();
});

test("Android text attachment PRs cannot inherit a Linux result", () => {
  const file_paths = ["browser/ui/webui/ai_chat/ai_chat_ui_page_handler.cc"];
  const title = "[AI Chat]: Support text file uploads on Android";
  expect(recipeFor({ title, file_paths })).toMatchObject({ id: "android-leo-files", platform: "Android" });
  expect(recipeFor({ title, file_paths: ["browser/ai_chat/other.cc"] })).toBeNull();
  expect(recipeFor({ title: title.replace("Android", "iOS"), file_paths })).toBeNull();
});

test("the Store page and control receive identical inert markup, and a header mismatch fails", async () => {
  let target, handler;
  const served = [];
  const page = {
    route: async (url, serve) => { target = url; handler = serve; },
    goto: async (url) => {
      expect(url).toBe(target);
      await handler({
        request: () => ({ isNavigationRequest: () => true, url: () => target,
          headers: () => ({ "user-agent": served.length ? candidate.ua : control.ua }) }),
        fulfill: ({ body }) => { served.push(body); },
      });
    },
    url: () => target, title: () => "Local fixture",
    evaluate: () => served.length === 1 ? control : candidate,
    unroute: vi.fn(),
  };
  expect(await webStore(page)).toEqual({ labels: "present", ua: "present" });
  expect(served[0]).toBe(served[1]);
  expect(served[0]).toContain("Add to Chrome");
  expect(served[0]).not.toMatch(/Brave|<script|<a /);
  page.evaluate = () => control;
  await expect(webStore(page)).rejects.toThrow("Header and JS user agent disagree");
  expect(page.unroute).toHaveBeenCalledTimes(3);
});

test("the channel logo needs a decoded light-theme resource displayed inside the drawer", async () => {
  const img = {
    currentSrc: "chrome://extensions/images/product_logo.png", decode: vi.fn(), naturalWidth: 32, naturalHeight: 32,
    getBoundingClientRect: () => ({ width: 24, height: 24 }), checkVisibility: () => true,
  };
  const active = vi.fn();
  const page = { locator: () => ({ click: active, waitFor: vi.fn(), evaluate: (fn) => fn(img) }) };
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("innerWidth", 392);
  try {
    expect(await drawerLogo(page)).toBe(true);
    expect(img.decode).toHaveBeenCalledOnce();
    expect(active).toHaveBeenCalledOnce();
    img.naturalWidth = 0;
    expect(await drawerLogo(page)).toBe(false);
    img.naturalWidth = 32;
    img.currentSrc = "chrome://resources/images/chrome_logo_dark.svg";
    expect(await drawerLogo(page)).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
