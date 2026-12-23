// These match reviewed source fragments, without compiling Swift or Objective-C++.
// Keep the Recap URL intact when stripping comments. Other string contents
// cannot supply a match. Withhold results on unsupported multiline literals.
function normalize(text) {
  if (typeof text !== "string" || text.includes('"""')) return "";
  return text.replace(/"(?:\\.|[^"\\\n])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (part) => part === '"brave://recap"' ? part : part.startsWith('"') ? '""' : " ")
    .replace(/\s+/g, " ").trim();
}

const base = "ios/brave-ios/Sources/";
const web = base + "Web/";
const ntp = base + "Brave/Frontend/Browser/NewTabPage/";
const stats = ntp + "Sections/StatsSectionProvider.swift";
const controller = ntp + "NewTabPageViewController.swift";

const rules = [
  {
    check: "ios-cancel-error",
    title: /\bcancel and display error\b/i,
    paths: [web + "TabPolicyDecider.swift", web + "TabStateImpl.swift",
      web + "Chromium/TabCWVNavigationHandler.swift", "ios/browser/api/web_view/brave_web_view.mm"],
    verify(policy, state, handler, bridge) {
      return policy.includes("enum WebPolicyDecision: Equatable { case allow case cancel case cancelAndDisplayError(NSError) }")
        && state.includes("let decision = await task(policyDecider) if decision != .allow { return decision }")
        && state.includes("return await resolvedPolicyDecision(for: policyDeciders) { policyDecider in await policyDecider.tab( self, shouldAllowRequest: request,")
        && handler.includes("switch policy { case .allow: decisionHandler(.allow, nil) case .cancel: decisionHandler(.cancel, nil) case .cancelAndDisplayError(let error): decisionHandler(.cancel, error) }")
        && handler.includes("decisionHandler(policy == .allow ? .allow : .cancel)")
        && bridge.includes("case CWVNavigationActionPolicyCancel: std::move(block_callback) .Run(CancelDecision(error)); break;")
        && bridge.includes("CancelDecision(NSError* error) { if (error) { return web::WebStatePolicyDecider::PolicyDecision::CancelAndDisplayError( error); } return web::WebStatePolicyDecider::PolicyDecision::Cancel(); }");
    },
    summary: "The iOS request handler forwards an error with cancellation. The native bridge distinguishes cancellation with an error from plain cancellation. No interstitial was rendered.",
  },
  {
    check: "ios-recap-banner",
    title: /\brecap\b.*\bbanner\b/i,
    paths: [stats, controller, base + "BraveShields/RecapNTPBanner.swift"],
    verify(section, page, banner) {
      return section.includes("private var showsRecapBanner: Bool { FeatureList.kBraveRecap.enabled && !isPrivateBrowsing && prefs.integer(forPath: kNewTabPageRecapPromoDismissedVersionPrefName) < kCurrentRecapPromoVersion && shieldStats.adsAndTrackersBlocked >= kMinBlockedForRecapPromo }")
        && section.includes("return showsRecapBanner || Preferences.NewTabPage.showNewTabPrivacyHub.value ? 1 : 0")
        && section.includes("if showsRecapBanner { let cell = collectionView.dequeueReusableCell(for: indexPath) as RecapNTPBannerCell")
        && section.includes("dismissPressed: { [weak self] in self?.dismissRecapBanner() }")
        && section.includes("private func dismissRecapBanner() { prefs.set(kCurrentRecapPromoVersion, forPath: kNewTabPageRecapPromoDismissedVersionPrefName) }")
        && page.includes("recapPrefsChangeRegistrar.addObserver(forPath: kNewTabPageRecapPromoDismissedVersionPrefName) { [weak self] _ in self?.collectionView.reloadData() }")
        && banner.includes("Button { dismissPressed() } label: { Label(Strings.close,");
    },
    summary: "The iOS Recap banner checks the feature flag, private mode, dismissal version and blocking threshold. The close action stores the version. Display and dismissal after opening remain untested.",
  },
  {
    check: "ios-recap-menu",
    title: /\bstats widget\b.*\brecap\b|\brecap\b.*\bstats widget\b/i,
    paths: [stats, controller],
    verify(section, page) {
      return section.includes("isBraveRecapEnabled: FeatureList.kBraveRecap.enabled")
        && section.includes("if showsMoreOptionsButton { Menu { menuItems } label:")
        && section.includes(".contextMenu { menuItems } .disabled(isPrivateBrowsing)")
        && section.includes("private var menuItems: some View { if isBraveRecapEnabled { Button { openBraveRecapPressed() } label: { Label(Strings.PrivacyHub.openBraveRecapActionTitle,")
        && section.includes("openBraveRecapPressed: { [weak self] in self?.openBraveRecapPressed() }")
        && page.includes('openBraveRecapPressed: { [weak self] in self?.delegate?.navigateToInput( "brave://recap", inNewTab: false, switchingToPrivateMode: false ) }');
    },
    summary: "The iOS stats button and context menu share a flag-gated Recap action. The page callback requests brave://recap in the current tab. Gestures and navigation were not exercised.",
  },
];

export function iosRules(pr) {
  return rules.filter(({ title, paths }) => title.test(pr.title) && paths.every((path) => pr.file_paths.includes(path)))
    .map(({ check, paths, verify, summary }) => ({
      check, paths,
      evaluate(data) {
        if (verify(...paths.map((path) => normalize(data[path])))) return summary;
      },
    }));
}
