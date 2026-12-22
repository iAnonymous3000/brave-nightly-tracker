import { classifyObservation } from "./availability.js";
import { recipeFor } from "./test-plan.js";
import { androidReport } from "../../scripts/android/results.mjs";

function sample() {
  const version = "v1.123.10";
  const specs = [
    { platform: "Android", id: "android-recap", flagId: "brave-recap", flag: "BraveRecap" },
    { platform: "Android", id: "android-onboard-menu", conditional: true },
  ];
  const asset = { version, sha256: "a".repeat(64), selected: specs.map((spec) => spec.id) };
  const device = { version, sha256: asset.sha256, results: [
    { id: "android-onboard-menu", flag_id: null, baseline: "absent", positive: null, negative: null, enabled: null },
    { id: "android-recap", flag_id: "brave-recap", baseline: "absent",
      positive: "present", negative: "absent", enabled: null, debug: "never publish" },
  ] };
  return { asset, device, version, specs, read: () => androidReport(asset, device, version, specs) };
}

test("returns the exact planned Android results without arbitrary device fields", () => {
  const { read, asset } = sample();
  const report = read();
  expect(report.metadata).toEqual({ api: 35, arch: "x86_64", sha256: asset.sha256, version: asset.version });
  expect(report.results.map((item) => item.id)).toEqual(asset.selected);
  expect(report.results[0]).not.toHaveProperty("debug");
  expect(report.inconclusive).toEqual([]);
});

test.each(["version", "checksum", "missing", "duplicate", "extra", "wrong flag", "invalid outcome", "selection", "platform"])(
  "reject an Android result with %s", (kind) => {
    const { read, asset, device, specs } = sample();
    if (kind === "version") device.version = "v1.100.1";
    if (kind === "checksum") device.sha256 = "e".repeat(64);
    if (kind === "missing") device.results.pop();
    if (kind === "duplicate") device.results[1] = device.results[0];
    if (kind === "extra") device.results.push({ id: "other" });
    if (kind === "wrong flag") device.results[1].flag_id = "brave-android-extensions";
    if (kind === "invalid outcome") device.results[0].baseline = "passed";
    if (kind === "selection") asset.selected.reverse();
    if (kind === "platform") specs[0].platform = "Linux";
    expect(read).toThrow();
  });

test("an inconclusive control or incomplete setup must also fail an Android-only trial", () => {
  const { read, device, specs } = sample();
  device.results[1].negative = "present";
  expect(read().inconclusive).toEqual([specs[0]]);
  device.results[0].baseline = "inconclusive";
  expect(read().inconclusive).toEqual(specs);
});

test.each([
  ["Fit the brave://extensions toolbar on phones", "chromium_src/chrome/browser/resources/extensions/toolbar.css"],
  ["Fix red brave://extensions background", "chromium_src/chrome/browser/ui/color/chrome_color_mixers.cc"],
  ["Make brave://extensions fit phone screens", "chromium_src/chrome/browser/resources/extensions/item_list.css"],
])("direct layout and navigation are separate checks for %s", (title, file) => {
  const page = recipeFor({ title: "[Android] " + title, file_paths: [file] });
  const menu = recipeFor({ title: "[Android] Allow extensions on internal pages on phones",
    file_paths: ["android/appmenu/BraveExtensionsMenuItemViewBinder.java"] });
  const direct = { baseline: "present", positive: "present", negative: "present" };
  const gated = { baseline: "absent", positive: "present", negative: "absent" };
  expect(classifyObservation(page, direct)).toBe("default");
  expect(classifyObservation(menu, direct)).toBe("inconclusive");
  expect(classifyObservation(page, gated)).toBe("inconclusive");
  expect(classifyObservation(menu, gated)).toBe("flag");
});
