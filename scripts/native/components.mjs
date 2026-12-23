import assert from "node:assert/strict";

// Reduced browser fixtures never grant an upstream method pass.
const downloads = "browser/ui/views/download/bubble/download_toolbar_ui_controller_browsertest.cc";
const icons = [
  ["download-status-icon", "InsecureDownloadIcon"],
  ["download-recreated-button", "InsecureDownloadIconOnButtonCreated"],
  ["download-engaged-color", "InsecureDownloadColorSurvivesEngagedIconUpdate"],
];
const probes = {
  views: ["windows-frame-geometry", "workspace-switch-routing", "leo-notification-routing", "peek-tab-lifecycle"],
  routing: icons.map(([id, suffix]) => ({ id, path: downloads, name: "DownloadToolbarInsecureIconTest." + suffix, status: "passed" })),
  adhelper: ["FocusRequest", "FocusRetryBudget", "SupersededResponse", "CancelPendingRetry"].map((name) => "AdHelperProbe." + name),
  android: ["AndroidProbe.ToolbarPolicy", "AndroidProbe.SidePanelSizing"],
};

const checks = [
  ["views", 1, "browser/ui/views/frame/brave_browser_frame_view_win.cc",
    /^Reserve the top border outline of restored Windows frames\.?$/i,
    "Frame inset and caption calculations ran with synthetic geometry. No Windows rendering or physical display."],
  ["views", 1, "browser/workspaces/workspace_service.cc",
    /^(?:\[Workspace\] Follow ups - fixing nits, adding test|Restore tabs when switching to a closed workspace)\.?$/i,
    "Workspace switching exercised save, restore and stale read handling with in-memory windows. No on-disk session or browser restart."],
  ["views", 1, "browser/ai_chat/ai_chat_notification_handler.cc",
    /^(?:\[AI Chat\] )?Show completion notifications as OS notifications\.?$/i,
    "A simulated click exercised conversation routing and notification closure. OS delivery, visibility and user settings were not tested."],
  ["views", 1, "browser/ui/peek/peek_controller_impl.cc",
    /^Keep a Peek per tab across tab switches\.?$/i,
    "Active-tab switching and detach ran against synthetic tabs. No browser gesture, actual popup or evidence of default availability."],
  ["routing", 3, "chromium_src/chrome/browser/ui/views/download/bubble/download_toolbar_ui_controller.cc",
    /^(?:\[Downloads\] )?Set the insecure icon color when the button is created\.?$/i,
    "Icon updates, button recreation and engaged colors passed with a synthetic toolbar. No actual download, rendering or browser test."],
  ["adhelper", 3, "browser/brave_ads/tabs/ads_tab_helper.cc",
    /^(?:\[ads\] )?Trigger order extraction on credit card focus\.?$/i,
    "Synthetic field groups exercised focus requests, the retry limit and superseded responses. No real Autofill, orders, card data or renderer."],
  ["adhelper", 1, "browser/brave_ads/tabs/ads_tab_helper_browsertest.cc",
    /^(?:\[ads\] )?(?:Fix flaky )?BraveAdsTabHelperPinnedRetryDelayTest\.CancelsPendingRetryTimerOnNavigationToIneligiblePage\.?$/i,
    "The manual timer was cancelled on simulated navigation. This does not establish timing or flake rates in the upstream browser test."],
  ["android", 1, "browser/ui/android/toolbar/java/src/org/chromium/chrome/browser/toolbar/adaptive/settings/BraveRadioButtonGroupAdaptiveToolbarPreference.java",
    /^Hide the Wallet toolbar shortcut when disabled by policy\.?$/i,
    "The toolbar preference hid the disabled shortcut and exercised fallback selection with simulated policy and form factors. No device, policy delivery or persisted settings."],
  ["android", 1, "browser/ui/android/extensions/java/src/org/chromium/brave/browser/extensions/BraveSidePanelPopupFitter.java",
    /^(?:\[Android\] )?Show extension side panels in a popup\.?$/i,
    "Popup sizing and bounds ran against synthetic Android views. No extension, browser window or device."],
];

export function componentObservations(receipts, pending) {
  const rows = [];
  for (const [kind, expected] of Object.entries(probes)) {
    const receipt = receipts[kind];
    if (receipt === undefined) continue;
    assert.equal(receipt.status, "passed");
    assert.deepEqual(receipt.results, [], "Unexpected method credit");
    assert(Array.isArray(receipt.probes));
    assert.deepEqual([...receipt.probes].sort(byId), [...expected].sort(byId), "Unexpected component probes for " + kind);
    for (const [suite, count, path, title, detail] of checks) {
      if (kind !== suite) continue;
      for (const pr of pending) {
        if (!pr.files_truncated && pr.file_evidence_complete !== false && Array.isArray(pr.file_paths)
          && pr.file_paths.includes(path) && title.test(pr.title)) rows.push({ pr, kind, count, detail });
      }
    }
  }
  return rows;
}

function byId(a, b) {
  return (a.id ?? a).localeCompare(b.id ?? b);
}
