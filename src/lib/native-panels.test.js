// @vitest-environment node
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { panelDiagnostic, panelPoint, panelProbes, seedSettingsPanel, visibleAlongside } from "../../scripts/native-desktop/panels.mjs";
import { panelCases } from "./native-panels.js";

const tree = [
  "id=168 window class_name=BraveBrowserRootView name=NightlyTrackerPanelHost - Brave name_from=attribute (55, 65)-(1280, 887)",
  "++id=169 client class_name=NonClientView offset_container_id=168 (0, 0)-(1280, 887)",
  "++++id=165 unknown class_name=SidebarContainerView offset_container_id=169 (1244, 81)-(36, 806)",
  "++++++id=148 unknown class_name=SidebarItemsContentsView offset_container_id=165 (0, 0)-(36, 196)",
  "++++++++id=197 button FOCUSABLE class_name=SidebarItemView name=NightlyTrackerSettingsPanel name_from=attribute offset_container_id=148 (0, 164)-(36, 28) action=press",
].join("\n");

test("resolve the intended shortcut relative to its own window, ignoring desktop coordinates", () => {
  expect(panelPoint(tree)).toEqual({ x: 1262, y: 259, width: 1280, height: 887 });
  for (const invalid of [
    tree.replace("PanelHost", "OtherHost"), tree.replace("SettingsPanel", "AnotherPanel"),
    tree.replace("SidebarContainerView", "Toolbar"), tree.replace(" button ", " link "),
    tree.replace("FOCUSABLE", "INVISIBLE"), tree.replace("client class_name", "client INVISIBLE class_name"),
    tree.replace("action=press", "action=open"), tree.replace("FOCUSABLE", "FOCUSABLE restriction=disabled"),
    tree.replace("offset_container_id=169", "offset_container_id=165"), tree.replace("offset_container_id=169", "offset_container_id=987"),
    tree.replace("(0, 164)", "(0, 204)"), tree + "\n" + tree.split("\n").at(-1).replace("197", "198"),
  ]) expect(panelPoint(invalid)).toBeNull();
});

test("reject a replacement tab, hidden page or different active window", () => {
  const original = { id: 1, window: 4 };
  expect(visibleAlongside(original, original, true, true)).toBe(true);
  expect(visibleAlongside(original, { ...original, id: 2 }, true, true)).toBe(false);
  expect(visibleAlongside(original, { ...original, window: 5 }, true, true)).toBe(false);
  expect(visibleAlongside(original, null, true, true)).toBe(false);
  expect(visibleAlongside(null, null, true, true)).toBe(false);
  expect(visibleAlongside(original, original, false, true)).toBe(false);
  expect(visibleAlongside(original, original, true, false)).toBe(false);
});

test("seed only a fresh disposable profile and never overwrite preferences", async () => {
  const folder = await mkdtemp(join(tmpdir(), "nightly-journey-"));
  const profile = join(folder, "profile", "Default");
  try {
    await expect(seedSettingsPanel(join(folder, "Default"))).rejects.toThrow("disposable");
    await seedSettingsPanel(profile);
    const saved = await readFile(join(profile, "Preferences"), "utf8");
    expect(JSON.parse(saved).brave.sidebar.sidebar_items).toMatchObject([
      { url: "chrome://settings/", type: 1, open_in_panel: true, title: "NightlyTrackerSettingsPanel" },
    ]);
    await expect(seedSettingsPanel(profile)).rejects.toMatchObject({ code: "EEXIST" });
    expect(await readFile(join(profile, "Preferences"), "utf8")).toBe(saved);
  } finally {
    await rm(folder, { recursive: true });
  }
});

test("only the matching WebPanel change maps to the native settings probe", () => {
  const spec = panelCases.find((item) => item.id === "sidebar-settings-panel");
  expect(spec.path).toBe("browser/ui/sidebar/sidebar_web_panel_controller.cc");
  expect(spec.match.test("[WebPanel] Load the panel url after its tab is inserted")).toBe(true);
  expect(spec.match.test("Revert [WebPanel] Load the panel url after its tab is inserted")).toBe(false);
  expect(panelProbes[spec.id].fixture).toBe("tabs");
});

test("outside the isolated hosted display, do not create any fixture or launch a session", async () => {
  const session = vi.fn();
  vi.stubEnv("TRACKER_TAB_XVFB", "0");
  try {
    expect(await panelProbes["sidebar-settings-panel"].journey({ session })).toBe("inconclusive");
    expect(session).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

test("Linux tree with implicit parent offsets and separate duplicate IDs resolves only the named branch", () => {
  const linux = tree.replaceAll(/ offset_container_id=\d+/g, "")
    .replace("id=168 window", "id=-168 pane")
    .replace("NightlyTrackerPanelHost - Brave", "Brave")
    .replace("++id=169", "++id=148 tab class_name=BraveTab name=NightlyTrackerPanelHost selected=true (0, 0)-(50, 10)\n++id=169")
    .replace("SidebarItemView name=", "SidebarItemView checkable=false name=");
  expect(panelPoint(linux)).toEqual({ x: 1262, y: 259, width: 1280, height: 887 });
  expect(panelPoint(linux.replace("selected=true", "selected=false"))).toBeNull();
  expect(panelPoint(linux.replace("++++id=165", "++++++id=165"))).toBeNull();
});

test("native diagnostics retain geometry and fixed tags only", () => {
  const details = panelDiagnostic(tree.replace("name_from=attribute", "url=https://private.invalid/ value=private"));
  expect(details[0]).toMatchObject({ width: 36, height: 28, tags: ["button", "FOCUSABLE", "action=press"] });
  expect(JSON.stringify(details)).not.toMatch(/private|https|Tracker|name=|url=/);
});
