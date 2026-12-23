// Restrict each check to related titles and changed files. A source match says
// nothing about which profile, OS, flags or callback order a device will see.
const android = "android/java/org/chromium/chrome/browser/";
const ios = "ios/brave-ios/Sources/Brave/Frontend/Browser/";
const tabs = ios + "TabManager.swift";
const checks = [
  ["filter-cleanup", /content filtering/i, [android + "shields/ContentFilteringFragment.java"],
    (s) => s.includes("mFilterListAndroidHandler.updateFilterLists(")
      && s.includes("public void onDestroyView() { if (mFilterListAndroidHandler != null) { mFilterListAndroidHandler.close(); mFilterListAndroidHandler = null; } super.onDestroyView(); }"),
    "The Android filtering fragment closes and clears its handler before superclass teardown. Late callbacks were not simulated."],
  ["animation-cleanup", /shred animation/i, ["browser/brave_shields/android/java/src/org/chromium/chrome/browser/brave_shields/FirstPartyStorageCleanerAnimationFragment.java"],
    (s) => s.includes("public void onDestroyView() { if (mAnimationView != null) { mAnimationView.removeAllAnimatorListeners(); mAnimationView.cancelAnimation(); } if (mBlackFadeOverlay != null) { mBlackFadeOverlay.animate().setListener(null).cancel(); } super.onDestroyView(); }"),
    "The Android shred view teardown removes listeners and cancels both animations. Activity recreation remains untested."],
  ["popup-height", /popup sheet/i, ["browser/ui/android/extensions/java/src/org/chromium/brave/browser/extensions/BraveExtensionPopupSheet.java"],
    (s) => s.includes("private static final long SETTLE_DELAY_MS = 500;")
      && s.includes("mFillHeightCheck = this::fillHeightIfCollapsed;")
      && s.includes("if (mDestroyed || mIsSidePanel || mFillHeight || !mLoaded || !isCollapsed()) return; mSheetView.postDelayed(mFillHeightCheck, SETTLE_DELAY_MS);")
      && s.includes("private void fillHeightIfCollapsed() { if (mDestroyed || mFillHeight || !isCollapsed()) return; mFillHeight = true; sendBounds(); }"),
    "The popup sheet schedules a second collapse check after 500 ms before requesting full height. Actual popup sizing was not measured."],
  ["vpn-selection", /vpn region/i, [android + "vpn/activities/VpnServerSelectionActivity.java", android + "vpn/adapters/BraveVpnServerSelectionAdapter.java"],
    (s, adapter) => s.includes("public void onResumeWithNative() { super.onResumeWithNative(); if (mBraveVpnServerSelectionAdapter != null) { boolean isAutomatic = BraveVpnPrefUtils.isAutomaticServerSelection(); mAutomaticSwitch.setChecked(isAutomatic); updateAutomaticSelection(isAutomatic); mBraveVpnServerSelectionAdapter.refreshSelectedRegion(); } }")
      && adapter.includes("public void refreshSelectedRegion() { mActiveRegion = null; for (int i = 0; i < mRegions.size(); i++) { Region region = mRegions.get(i); boolean isChecked = !BraveVpnPrefUtils.isAutomaticServerSelection() && BraveVpnPrefUtils.getRegionIsoCode().equals(region.countryIsoCode);")
      && adapter.includes("notifyItemChanged(i, isChecked ? CheckedState.SET_CHECKED : CheckedState.SET_UNCHECKED);"),
    "The Android VPN screen requests a selection refresh on resume. Its adapter compares manual region codes. Radio buttons were not exercised."],
  ["ntp-profile", /profile.*(?:ntp|new tab)|(?:ntp|new tab).*profile/i, [android + "ntp/BraveNewTabPageLayout.java", android + "ntp/BraveNtpAdapter.java"],
    (s, adapter) => s.includes("Profile profile = assertNonNull(mProfile); mNtpAdapter = new BraveNtpAdapter( mActivity, profile, UserPrefs.get(profile),")
      && adapter.includes("mProfile = profile;") && !adapter.includes("getLastUsed"),
    "The new tab layout passes a profile and its preferences to the adapter, which assigns the provided profile. Profile switching was not tested."],
  ["opensearch-gate", /opensearch/i, [ios + "BrowserViewController/BVC+OpenSearch.swift", ios + "ShareActivity.swift"],
    (s, share) => s.includes("func evaluateWebsiteSupportOpenSearchEngine(in tab: some TabState) -> Bool { guard !FeatureList.kUseChromiumSearchEngines.enabled else { return false }")
      && share.includes("if !FeatureList.kUseChromiumSearchEngines.enabled, let onAddSearchEngine = callbacks.onAddSearchEngine, tab?.pageMetadataHelper?.metadata?.search != nil, tab?.visibleURL?.isSecureWebPage() == true { activities.append( BasicMenuActivity( activityType: .addSearchEngine,"),
    "The iOS OpenSearch eligibility and share menu checks both require Chromium search engines to be disabled. The active flag value was not checked."],
  ["vertical-bar", /vertical bar/i, [ios + "BrowserViewController/BrowserViewController.swift"],
    (s) => s.split("public override func viewIsAppearing(_ animated: Bool) {")[1]?.split("func ")[0].includes("if #available(iOS 27.1, *) { setNeedsUpdateOfVerticalBarConfiguration() }"),
    "The iOS view appearance method requests a vertical bar configuration update for iOS 27.1 or later. Launch layout remains untested."],
  ["private-window-reset", /private tabs/i, [tabs],
    (s) => s.includes("let privateTabsOpen = tabManagersInConnectedWindows.contains(where: { $0 !== excludedTabManager && $0.tabsCountForMode(isPrivate: true) > 0 }) guard !privateTabsOpen else { return } nonPersistentDataStore = nil privateConfiguration = getNewConfiguration(isPrivate: true)"),
    "The iOS store reset checks for private tabs in other connected windows before clearing the store reference. Window transitions were not exercised."],
  ["shred-store", /shred.*data store|data store.*shred/i, [tabs],
    (s) => s.includes("let dataStore = websiteDataStore(isPrivate: isPrivate)")
      && s.includes("await forgetData(for: urlsToShred, dataStore: dataStore)")
      && s.includes("private func websiteDataStore(isPrivate isPrivateBrowsing: Bool) -> WKWebsiteDataStore { let profile = isPrivateBrowsing ? profile.offTheRecordProfile : profile"),
    "The iOS data store helper selects the off-the-record profile for private browsing and a shred call supplies a store explicitly. Deletion remains untested."],
];

export function mobileRules(pr) {
  return checks.filter(([, title, paths]) => title.test(pr.title) && paths.every((path) => pr.file_paths.includes(path)))
    .map(([check, , paths, verify, summary]) => ({
      check, paths,
      evaluate(data) {
        const sources = paths.map((path) => data[path].replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "").replace(/\s+/g, " "));
        if (verify(...sources)) return summary;
      },
    }));
}
