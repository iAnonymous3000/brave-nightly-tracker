import { recipeFor } from "./test-plan.js";
import { storeOutcomes } from "../../scripts/android/extension-probes.mjs";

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
