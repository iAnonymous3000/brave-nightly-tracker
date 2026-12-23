// @vitest-environment node
import { restoredGroup, stripGeometry, stripOutcome, withTabSetupRetry } from "../../scripts/native-desktop/tabs.mjs";
import { nativeDesktopPlan } from "./native-desktop.js";

const version = "v1.104.17";
const proof = {
  version, tag_sha: "b".repeat(40), browser_sha: "c".repeat(40),
  release_url: "https://github.com/brave/brave-browser/releases/tag/" + version,
  published_at: "2026-12-23T01:17:37Z", checked_at: "2026-12-23T03:44:40Z",
  status: "included", release_platforms: ["Linux", "Windows"],
};
test("new title variants stay attached to the matching tab change and its specific merge", () => {
  const pr = {
    pr_number: 65010, title: "Relayout horizontal tabs when available width changes",
    file_paths: ["browser/ui/views/tabs/brave_tab_container.cc"], merge_commit_sha: "d".repeat(40),
    build_evidence: { ...proof, merge_sha: "d".repeat(40) },
  };
  const restore = { ...pr, pr_number: 65011, title: "[Tabs] Restore vertical tabs after a leading tab group",
    merge_commit_sha: "e".repeat(40), build_evidence: { ...proof, merge_sha: "e".repeat(40) } };
  const unrelated = { ...pr, pr_number: 65012, title: "Vertical tab cleanup" };
  expect(nativeDesktopPlan([pr, restore, unrelated]).map(({ id, merges }) => [id, merges])).toEqual([
    ["horizontal-tab-layout", { 65010: pr.merge_commit_sha }], ["vertical-group-restore", { 65011: restore.merge_commit_sha }],
  ]);
  expect(nativeDesktopPlan([{ ...pr, file_paths: ["browser/ui/foo.cc"] }])).toEqual([]);
});

const tabs = [-1, 41, 41, -1, -1].map((groupId, index) => ({
  groupId, index, pinned: index === 0, active: index === 4, windowId: 201,
}));
const vertical = [
  "id=708 unknown class_name=BraveVerticalTabStripRegionView (0, 0)-(220, 800)",
  ...["pin", "first", "second", "last", "extra"].map((name, index) =>
    "tab FOCUSABLE class_name=BraveTab name=about:blank#tracker-" + name + " (4, " + index * 36 + ")-(212, 32)"),
].join("\n");

test("restored order requires native vertical geometry, a pin and two tabs grouped together", () => {
  expect(restoredGroup(tabs, vertical)).toBe(true);
  for (const [index, patch] of [[0, { pinned: false }], [1, { groupId: 42 }], [3, { groupId: 41 }],
    [3, { windowId: 202 }], [4, { active: false }]]) {
    const changed = tabs.with(index, { ...tabs[index], ...patch });
    expect(restoredGroup(changed, vertical)).toBe(false);
  }
  expect(restoredGroup(tabs, vertical.replace("Vertical", "Horizontal"))).toBe(false);
  expect(restoredGroup(tabs, vertical.replace("tracker-last", "tracker-other"))).toBe(false);
  expect(restoredGroup(tabs, vertical.replace("(4, 36)", "(4, 0)"))).toBe(false);
});

function strip(grouped = false, width = 1120) {
  const size = grouped ? 137 : 140;
  return [
    "tabList class_name=BraveTabContainer offset_container_id=94 (0, 0)-(" + width + ", 40)",
    "button INVISIBLE class_name=BraveTabStripScrollButton name=Scroll towards the first tab (0, 0)-(0, 0)",
    ...Array.from({ length: 8 }, (_, i) =>
      "tab FOCUSABLE class_name=BraveTab name=fixture (" + (i * size + (grouped && i >= 2 ? 24 : 0)) + ", 0)-(" + size + ", 40)"),
    "button INVISIBLE class_name=BraveTabStripScrollButton name=Scroll towards the last tab (0, 0)-(0, 0)",
  ].join("\n");
}

test("tab widths must shrink at fixed container size and return exactly after removing the group", () => {
  const initial = stripGeometry(strip());
  const grouped = stripGeometry(strip(true));
  expect(stripOutcome(initial, grouped, initial)).toBe("passed");
  expect(stripOutcome(initial, initial, initial)).toBe("unobserved");
  expect(stripOutcome(initial, grouped, grouped)).toBe("inconclusive");
  expect(stripOutcome(initial, stripGeometry(strip(true, 1130)), initial)).toBe("inconclusive");
  expect(stripGeometry(strip(true, 1118))).toBeNull();
  expect(stripGeometry(strip(true).replace("INVISIBLE", "FOCUSABLE"))).toBeNull();
});

test("a setup timeout permits exactly one fresh launch before any horizontal measurement", async () => {
  const timeout = Object.assign(new Error("worker not ready"), { name: "TimeoutError" });
  const recover = vi.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce("passed");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await expect(withTabSetupRetry(recover)).resolves.toBe("passed");
    expect(recover).toHaveBeenCalledTimes(2);
    const slow = vi.fn().mockRejectedValue(timeout);
    await expect(withTabSetupRetry(slow)).rejects.toBe(timeout);
    expect(slow).toHaveBeenCalledTimes(2);
  } finally {
    warn.mockRestore();
  }
});

test("measured timeouts, setup errors and non-passing observations are final", async () => {
  const measured = vi.fn(async (mark) => {
    mark();
    throw Object.assign(new Error("no second measurement"), { name: "TimeoutError" });
  });
  await expect(withTabSetupRetry(measured)).rejects.toThrow("no second measurement");
  expect(measured).toHaveBeenCalledTimes(1);
  const missing = vi.fn().mockRejectedValue(new Error("wrong profile"));
  await expect(withTabSetupRetry(missing)).rejects.toThrow("wrong profile");
  expect(missing).toHaveBeenCalledTimes(1);
  for (const status of ["inconclusive", "unobserved", "passed"]) {
    const launch = vi.fn().mockResolvedValue(status);
    await expect(withTabSetupRetry(launch)).resolves.toBe(status);
    expect(launch).toHaveBeenCalledTimes(1);
  }
});
