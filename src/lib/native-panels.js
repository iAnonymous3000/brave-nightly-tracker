export const panelCases = [
  {
    id: "sidebar-settings-panel", revision: 1,
    match: /^\[WebPanel\] Load the panel URL after (?:its|the) tab is inserted\.?$/i,
    path: "browser/ui/sidebar/sidebar_web_panel_controller.cc",
    title: "Open Settings in a sidebar Web Panel",
    description: "With the Sidebar Web Panel flag enabled, clicking a synthetic sidebar shortcut loaded Settings alongside the active tab in the same window. This checks the visible result, without inspecting internal autofill initialization.",
  },
];
