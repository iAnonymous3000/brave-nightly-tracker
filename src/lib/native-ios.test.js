import { iosRules } from "../../scripts/native-source/ios.mjs";

const source = "ios/brave-ios/Sources/";
const web = source + "Web/";
const page = source + "Brave/Frontend/Browser/NewTabPage/";
const controller = page + "NewTabPageViewController.swift";
const stats = page + "Sections/StatsSectionProvider.swift";
const handler = web + "Chromium/TabCWVNavigationHandler.swift";
const bridge = "ios/browser/api/web_view/brave_web_view.mm";
const banner = source + "BraveShields/RecapNTPBanner.swift";

const cancellation = {
  [web + "TabPolicyDecider.swift"]: "enum WebPolicyDecision: Equatable { case allow case cancel case cancelAndDisplayError(NSError) }",
  [web + "TabStateImpl.swift"]: `
    let decision = await task(policyDecider)
    if decision != .allow { return decision }
    return await resolvedPolicyDecision(for: policyDeciders) { policyDecider in
      await policyDecider.tab( self, shouldAllowRequest: request, requestInfo: requestInfo )
    }`,
  [handler]: `switch policy {
    case .allow: decisionHandler(.allow, nil)
    case .cancel: decisionHandler(.cancel, nil)
    case .cancelAndDisplayError(let error): decisionHandler(.cancel, error)
  }
  decisionHandler(policy == .allow ? .allow : .cancel)`,
  [bridge]: `CancelDecision(NSError* error) {
    if (error) { return web::WebStatePolicyDecider::PolicyDecision::CancelAndDisplayError( error); }
    return web::WebStatePolicyDecider::PolicyDecision::Cancel();
  }
  case CWVNavigationActionPolicyCancel: std::move(block_callback) .Run(CancelDecision(error)); break;`,
};

const recap = {
  [stats]: `private var showsRecapBanner: Bool {
    FeatureList.kBraveRecap.enabled && !isPrivateBrowsing
    && prefs.integer(forPath: kNewTabPageRecapPromoDismissedVersionPrefName) < kCurrentRecapPromoVersion
    && shieldStats.adsAndTrackersBlocked >= kMinBlockedForRecapPromo
  }
  private func dismissRecapBanner() {
    prefs.set(kCurrentRecapPromoVersion, forPath: kNewTabPageRecapPromoDismissedVersionPrefName)
  }
  return showsRecapBanner || Preferences.NewTabPage.showNewTabPrivacyHub.value ? 1 : 0
  if showsRecapBanner { let cell = collectionView.dequeueReusableCell(for: indexPath) as RecapNTPBannerCell }
  dismissPressed: { [weak self] in self?.dismissRecapBanner() }
  isBraveRecapEnabled: FeatureList.kBraveRecap.enabled
  openBraveRecapPressed: { [weak self] in self?.openBraveRecapPressed() }
  if showsMoreOptionsButton { Menu { menuItems } label: { Image("test") } }
  .contextMenu { menuItems } .disabled(isPrivateBrowsing)
  private var menuItems: some View {
    if isBraveRecapEnabled { Button { openBraveRecapPressed() } label: {
      Label(Strings.PrivacyHub.openBraveRecapActionTitle, systemImage: "test")
    } }
  }`,
  [controller]: `recapPrefsChangeRegistrar.addObserver(forPath: kNewTabPageRecapPromoDismissedVersionPrefName) {
    [weak self] _ in self?.collectionView.reloadData()
  }
  openBraveRecapPressed: { [weak self] in
    self?.delegate?.navigateToInput( "brave://recap", inNewTab: false, switchingToPrivateMode: false )
  }`,
  [banner]: 'Button { dismissPressed() } label: { Label(Strings.close, systemImage: "test") }',
};

function check(title, files, expected) {
  const pr = { title, file_paths: Object.keys(files) };
  const [rule] = iosRules(pr);
  expect(rule.check).toBe(expected);
  expect(rule.evaluate(files)).toMatch(/untested|not exercised|No interstitial/);
  expect(iosRules({ ...pr, title: "Updated unrelated source" })).toEqual([]);
  expect(iosRules({ ...pr, file_paths: pr.file_paths.slice(1) })).toEqual([]);
  for (const path of rule.paths) {
    expect(rule.evaluate({ ...files, [path]: "/* " + files[path] + " */" })).toBeUndefined();
  }
  return (path, from, to) => {
    expect(files[path]).toContain(from);
    expect(rule.evaluate({ ...files, [path]: files[path].replace(from, to) })).toBeUndefined();
  };
}

test("cancellation must carry the error through both languages", () => {
  const rejects = check("[iOS] Add support for cancel and display error", cancellation, "ios-cancel-error");
  rejects(handler, "decisionHandler(.cancel, error)", "decisionHandler(.cancel, nil)");
  rejects(bridge, "CancelDecision(error)", "CancelDecision(nil)");
  rejects(bridge, "CancelAndDisplayError( error)", "Cancel()");
  rejects(handler, "decisionHandler(policy == .allow", "decisionHandler(policy != .allow");
});

test("the banner needs all eligibility checks, a close button and a preference observer", () => {
  const rejects = check("Brave Recap NTP banner", recap, "ios-recap-banner");
  rejects(stats, "!isPrivateBrowsing", "isPrivateBrowsing");
  rejects(stats, ">= kMinBlockedForRecapPromo", "< kMinBlockedForRecapPromo");
  rejects(stats, "prefs.set(kCurrentRecapPromoVersion", "prefs.set(0");
  rejects(controller, "reloadData()", "reloadLater()");
  rejects(banner, "dismissPressed()", "openRecapPressed()");
});

test("both menus must share a gated action with the exact current-tab Recap URL", () => {
  const rejects = check("Add stats widget action for Brave Recap", recap, "ios-recap-menu");
  rejects(stats, "if isBraveRecapEnabled", "if true");
  rejects(stats, ".contextMenu { menuItems }", ".contextMenu { other }");
  rejects(controller, "brave://recap", "brave://recap-extra");
  rejects(controller, "inNewTab: false", "inNewTab: true");
  rejects(controller, "openBraveRecapPressed:", "// openBraveRecapPressed:");
});
