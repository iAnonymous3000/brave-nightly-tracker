// Inspect only reviewed release paths. Literal inputs, URLs and expressions
// are never taken from the PR. These checks do not execute the source.
const ads = "components/brave_ads/";
const renderer = ads + "content/renderer/";
const tabs = ads + "core/internal/tabs/tab_manager.cc";
const conversions = ads + "core/internal/user_engagement/conversions/conversions.cc";
const helper = "browser/brave_ads/tabs/ads_tab_helper";
const passwords = "browser/password_manager/android/";
const patch = "patches/components-password_manager-core-browser-";
const vpn = "components/brave_vpn/app/v2/helper/";
const callback = "void Conversions::GetCampaignConversionsAndAdEventsForConversionCheckCallback(";
const profileFlag = "brave_sync::features::IsBraveAndroidSyncPasswordsInProfileStoreEnabled()";
const preference = "brave_sync::features::kBraveAndroidSyncPasswordsInProfileStore";
// Preserve spaces between identifiers. "return foo" and "returnfoo" differ.
const fold = (text) => text.replace(/\s+/g, (space, index) =>
  /\w/.test(text.charAt(index - 1)) && /\w/.test(text.charAt(index + space.length)) ? " " : "");

// Ignore comments, inert examples and quoted code. Preserve only the fixture
// duration, its parameter key and the three reviewed build declarations.
const literals = new Set(['"order_fetch_retry_initial_delay"', '"1h"', '"win/process_access_win.cc"',
  '"win/process_access_win.h"', '"win/process_access_win_unittest.cc"']);
function code(source, path) {
  if (typeof source !== "string" || source.length > 1024 * 1024) return "";
  if (path.endsWith(".patch")) {
    // Only added lines in the single hunk for this file can establish a guard.
    const parts = source.split(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@[^\n]*\n/m);
    if (parts.length !== 2) return "";
    source = parts[1].split("\n").filter((line) => line.startsWith("+")).map((line) => line.slice(1)).join("\n");
  }
  if (path.endsWith(".gn")) source = source.replace(/#[^\n]*/g, "");
  else source = source.replace(/\\\r?\n/g, "");
  const clean = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|R"\([\s\S]*?(?:\)"|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g,
    (part) => part.startsWith("/") ? " " : literals.has(part) ? part : '""');
  if (/^\s*#\s*if\s*(?:\(\s*)?(?:0|false)\b/m.test(clean) || clean.includes('R"')) return "";
  return fold(clean);
}

// Require one definition. Keep the assertions ordered within its braces,
// even when a later method contains a similar assignment or callback.
function within(source, signature, ...parts) {
  const key = fold(signature);
  const start = source.indexOf(key);
  if (start < 0 || /\w/.test(source.charAt(start - 1)) || start !== source.lastIndexOf(key)) return false;
  const brace = source.indexOf("{", start);
  if (brace < 0 || source.slice(start, brace).includes(";")) return false;
  let depth = 1;
  for (let i = brace + 1; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] !== "}" || --depth) continue;
    const body = source.slice(brace, i + 1);
    let offset = 0;
    return parts.every((part) => {
      const snippet = fold(part);
      const at = body.indexOf(snippet, offset);
      offset = at + snippet.length;
      return at !== -1 && (!snippet.startsWith("{") || at === 0);
    });
  }
  return false;
}

const rules = [
  ["ads-sponsored-observer", /notify.*sponsored content updates/i, [ads + "browser/ads_service_impl.cc"],
    (service) => within(service, "void AdsServiceImpl::RegisterOrUnregisterSponsoredContentServiceObservation(",
      "{ if (IsNotificationAdsEnabled() || IsSponsoredAdsEnabled()) { if (!sponsored_content_service_observation_.IsObserving()) {" +
      "sponsored_content_service_observation_.Observe(base::to_address(sponsored_content_service_)); } }" +
      "else if (sponsored_content_service_observation_.IsObserving()) { sponsored_content_service_observation_.Reset(); } }")
      && within(service, "void AdsServiceImpl::OnSponsoredConversionConfigContentDidUpdate(",
        "{ if (!bat_ads_client_notifier_remote_.is_bound()) { return; }" +
        "bat_ads_client_notifier_remote_->NotifySponsoredContentComponentDidChange("),
    "The Ads service checks notification and sponsored ad preferences before observing updates and forwards changes to a bound notifier. Component delivery was not exercised."],

  ["ads-focus-observer", /order extraction on credit card focus/i, [helper + ".cc"],
    (tab) => within(tab, "void AdsTabHelper::MaybeWatchForPaymentFieldFocus(",
      "{ if (!ShouldProcessOrderExtraction()) { return; }" +
      "credit_card_field_focus_observer_ = std::make_unique<CreditCardFieldFocusObserver>(*web_contents()," +
      "base::BindRepeating(&AdsTabHelper::MaybeRequestOrderExtractionPatternsOnCreditCardFieldFocus,")
      && within(tab, "void AdsTabHelper::MaybeRequestOrderExtractionPatternsOnCreditCardFieldFocus(",
        "{ if (!ShouldProcessOrderExtraction()) { return; }", "RequestOrderExtractionPatterns(); }"),
    "The tab helper connects the payment-field focus observer to a guarded request for patterns. No focus event, form or service request was tested."],

  ["ads-deferred-conversion", /defer conversions until order/i, [conversions],
    (src) => within(src, callback,
      "if (!not_requiring_extraction_buckets.empty()) { ConvertMatchingAdEvents(tab_id, ad_events, std::move(not_requiring_extraction_buckets),",
      "pending_conversion.campaign_conversion_buckets = std::move(requiring_extraction_buckets);",
      "pending_conversion_by_tab_id_[tab_id] = std::move(pending_conversion); }")
      && within(src, "void Conversions::OnDidCloseTab(", "{ FinishOrderExtraction(tab_id);"),
    "The conversion callback handles campaigns without extraction separately and stores deferred campaigns by tab. The close handler calls the completion path. Timing remains untested."],

  ["ads-check-sequence", /stale order to a conversion/i, [conversions],
    (src) => within(src, "void Conversions::MaybeConvert(",
      "const size_t conversion_check_sequence_number = ++next_conversion_check_sequence_number_;",
      "conversion_check_sequence_number_by_tab_id_[tab_id] = conversion_check_sequence_number;")
      && within(src, "bool Conversions::IsCurrentConversionCheckAttempt(",
        "base::FindOrNull(conversion_check_sequence_number_by_tab_id_, tab_id);",
        "return current_sequence_number != nullptr && *current_sequence_number == conversion_check_sequence_number;")
      && within(src, callback,
        "const bool allow_reading_extracted_order = IsCurrentConversionCheckAttempt(tab_id, conversion_check_sequence_number);",
        "if (!allow_reading_extracted_order) { return ConvertMatchingAdEvents(tab_id, ad_events, std::move(requiring_extraction_buckets), campaign_conversion_cap, std::move(campaign_conversion_counts), false); }"),
    "A per-tab sequence check controls whether the conversion callback can read cached order information. Out-of-order callbacks were not simulated."],

  ["ads-completion", /resume pending conversions.*extraction/i, [conversions, tabs],
    (src, manager) => within(manager, "void TabManager::OnNotifyOrderExtractionHasResolved(",
      "if (id_requested) {", "if (value_requested) {", "NotifyTabExtractedOrder(*tab); }")
      && within(src, "void Conversions::OnTabExtractedOrder(", "FinishOrderExtraction(tab.id); }")
      && within(src, "void Conversions::FinishOrderExtraction(",
        "if (!pending_conversion_entry) { return; }", "pending_conversion_by_tab_id_.erase(tab_id); ConvertMatchingAdEvents("),
    "The tab manager places its completion notification after both field branches. The completion handler removes pending state before conversion. Runtime ordering remains untested."],

  ["ads-before-cache-clear", /deferred conversion.*page.s order/i, [tabs, conversions],
    (manager, src) => within(manager, "void TabManager::OnNotifyTabDidChange(",
      "const bool should_clear_extracted_order = ShouldClearExtractedOrder(does_exist, tab, redirect_chain);",
      "if (should_clear_extracted_order) { ClearExtractedOrdersForTab(tab); }")
      && within(manager, "void TabManager::ClearExtractedOrdersForTab(",
        "{ NotifyTabWillClearExtractedOrder(tab); tab.extracted_orders_by_campaign_id.clear(); }")
      && within(src, "void Conversions::OnTabWillClearExtractedOrder(", "{ FinishOrderExtraction(tab.id);"),
    "The tab-change path notifies observers before clearing cached campaign orders. The conversion observer calls the completion handler. No navigation was simulated."],

  ["ads-hidden-nested-id", /order id fallback.*aria-hidden/i, [renderer + "order_id_extractor_util.cc"],
    (src) => within(src, "std::optional<std::string> MaybeExtractOrderId(",
      "return MaybeFindCapturedIdUsingRegexes(", "mojom_order_patterns.id_validation_pattern, include_aria_hidden_elements);")
      && within(src, "std::optional<std::string> MaybeFindCapturedIdUsingRegexes(",
        "ranges = CollectElementTextRanges(document_element,", "number_of_descendant_levels_to_search, include_aria_hidden_elements, buffer);")
      && within(src, "std::vector<ElementTextRangeInfo> CollectElementTextRanges(",
        "if (!include_aria_hidden_elements && IsAriaHiddenElement(child_element)) { continue; }"),
    "The order ID fallback passes the hidden-content option into the nested text traversal. Matching behavior in the renderer remains untested."],

  ["ads-hidden-fallback", /fall back to aria-hidden.*order extraction/i,
    [renderer + "order_extractor.cc", renderer + "order_extractor_selector_util.cc"],
    (src, selector) => within(src, "void OrderExtractor::ExtractOrder(",
      "CollectTextNodes(web_document, false);", "MaybeExtractOrderId(web_document, text_nodes, *mojom_order_patterns, false);",
      "if (!mojom_extracted_order->id || !match) {", "CollectTextNodes(web_document, true);",
      "if (!mojom_extracted_order->id) { mojom_extracted_order->id = MaybeExtractOrderId(web_document, aria_hidden_inclusive_text_nodes, *mojom_order_patterns, true); }",
      "if (!match) { match = MaybeExtractOrderValue(web_document, aria_hidden_inclusive_text_nodes, *mojom_order_patterns); }")
      && within(selector, "bool ShouldSkipSubtree(", "if (include_aria_hidden_elements || !web_node.IsElementNode()) { return false; }",
        "return IsAriaHiddenElement(web_node.To<blink::WebElement>());"),
    "The renderer source retries missing order fields with hidden content included. Visible and hidden duplicates were not tested in a page."],

  ["ads-retry-test", /cancelsPendingRetryTimerOnNavigationToIneligiblePage/i, [helper + "_browsertest.cc"],
    (src) => within(src, "BraveAdsTabHelperPinnedRetryDelayTest()",
      'InitAndEnableFeatureWithParameters(kOrderFetcherFeature, {{"order_fetch_retry_initial_delay", "1h"}});')
      && within(src, "IN_PROC_BROWSER_TEST_F(BraveAdsTabHelperPinnedRetryDelayTest, CancelsPendingRetryTimerOnNavigationToIneligiblePage)",
        "ASSERT_TRUE(base::test::RunUntil([ads_tab_helper]() { return ads_tab_helper->IsOrderFetchRetryTimerRunningForTesting(); }));",
        "SimulateHttpStatusCodePage(net::HTTP_NOT_FOUND);",
        "EXPECT_FALSE(ads_tab_helper->IsOrderFetchRetryTimerRunningForTesting()); }"),
    "The browser test fixture sets a one-hour retry delay. Its test checks the timer before and after a simulated missing page. The test was not executed by this source check."],

  ["ads-order-options", /order extraction flags.*search result ad/i,
    [ads + "content/browser/creatives/search_result_ad/creative_search_result_ad_mojom_web_page_entities_extractor.cc"],
    (src) => within(src, "CreativeSearchResultAdCampaignConversionParseResultType ExtractCampaignConversionMojomProperty(",
      "mojom_campaign_conversion->should_extract_id = MaybeGetNestedBoolValue(*mojom_order_entity, kCampaignConversionDataOrderExtractIdPropertyName).value_or(false);",
      "mojom_campaign_conversion->should_extract_value = MaybeGetNestedBoolValue(*mojom_order_entity, kCampaignConversionDataOrderExtractValuePropertyName).value_or(false);",
      "if (checkout_url_pattern && !checkout_url_pattern->empty()) { mojom_campaign_conversion->checkout_url_pattern = std::move(checkout_url_pattern); }"),
    "The search ad parser reads ID and value flags separately, with false defaults, and assigns a checkout pattern only when nonempty. No parser inputs were executed."],

  ["android-store-routing", /sync passwords.*profile store/i,
    [patch + "features-password_manager_features_util.cc.patch", patch + "sync-password_data_type_controller.cc.patch"],
    (saves, sync) => saves === fold(`#if BUILDFLAG(IS_ANDROID) if (${profileFlag} && sync_service && sync_service->IsSyncFeatureEnabled()) { return false; } #endif`)
      && sync === fold(`if (!${profileFlag}) { overridden_context.sync_mode = syncer::SyncMode::kTransportOnly; }`),
    "The account storage and sync controller patches both reference the Android profile-store flag. The transport-only override is conditional on the flag being off. Store selection was not exercised."],

  ["android-store-retention", /account-store passwords.*sync disable/i,
    [passwords + "brave_wipe_model_upon_sync_disabled_behavior.cc", patch + "sync-password_sync_bridge.cc.patch"],
    (policy, bridge) => within(policy, "syncer::WipeModelUponSyncDisabledBehavior GetWipeModelUponSyncDisabledBehavior(",
      `{ const bool wipe_account_store_upon_sync_disabled = is_account_store.value() && !base::FeatureList::IsEnabled(${preference});`,
      "return wipe_account_store_upon_sync_disabled ? syncer::WipeModelUponSyncDisabledBehavior::kAlways : syncer::WipeModelUponSyncDisabledBehavior::kNever; }")
      && bridge.includes(fold(`#if BUILDFLAG(IS_ANDROID) CHECK(!password_store_sync_->IsAccountStore() || ${profileFlag}); #else`)),
    "The Android sync-disable policy selects the non-wiping mode when the profile-store flag is enabled. The bridge patch references the same flag. Data retention was not tested."],

  ["android-store-init", /migrate account-store passwords.*profile store/i,
    ["browser/profiles/brave_profile_manager.cc", passwords + "brave_account_to_profile_password_migration.cc"],
    (profile, migration) => within(profile, "void BraveProfileManager::DoFinalInitForServices(",
      "#if BUILDFLAG(IS_ANDROID) content::URLDataSource::Add(profile, std::make_unique<ThemeSource>(profile));" +
      "brave_password_manager::MaybeMigrateAccountPasswordsToProfileStore(profile); #endif")
      && within(migration, "void MaybeMigrateAccountPasswordsToProfileStore(",
        `{ if (!base::FeatureList::IsEnabled(${preference})) { FinishAsync(std::move(on_complete)); return; }`,
        "if (profile->GetUserData(kMigratorUserDataKey)) { FinishAsync(std::move(on_complete)); return; }",
        "AccountToProfilePasswordMigrator::CreateAndStart("),
    "Android profile initialization calls the migration entry point. Its source checks the feature flag and an existing migration before starting. No password stores were opened."],

  ["vpn-lan-declarations", /vpn.*lan permits.*fixed local ranges/i,
    ["browser/brave_vpn/win/brave_vpn_wireguard_service/service/wireguard_firewall.cc"],
    (src) => src.includes("constexpr Ipv4Prefix kLocalIpv4Prefixes[]={")
      && src.includes("constexpr Ipv6Prefix kLocalIpv6Prefixes[]={")
      && src.includes("static_assert(AreValidPrefixLengths(),")
      && within(src, "DWORD AddPermitLocalNetwork(", "for (const auto& prefix : kLocalIpv4Prefixes) {",
        "for (const auto& prefix : kLocalIpv6Prefixes) {"),
    "The Windows VPN source declares fixed IPv4 and IPv6 prefix tables, asserts prefix lengths and iterates both tables in its local-network policy. Firewall behavior remains untested."],

  ["vpn-helper-declarations", /agents query the helper process.*windows/i, [vpn + "BUILD.gn", vpn + "helper_app.cc"],
    (build, app) => build.includes('if(is_win){sources+=["win/process_access_win.cc","win/process_access_win.h",]}')
      && build.includes('if(is_win){sources+=["win/process_access_win_unittest.cc"]}')
      && within(app, "int HelperApp::RunMainLoop(",
        "{ #if BUILDFLAG(IS_WIN) if (!AllowAgentsToQueryHelperProcess()) { return 1; } #endif"),
    "The Windows build includes the VPN helper process-access source and its unit test. The helper entry point checks for a successful setup call. No Windows process permissions were tested."],
];

export function servicesExtra(pr) {
  if (!Array.isArray(pr?.file_paths) || typeof pr.title !== "string" || /\brevert(?:s|ed)?\b/i.test(pr.title)) return [];
  return rules.filter(([, topic, paths]) => topic.test(pr.title) && paths.every((path) => pr.file_paths.includes(path)))
    .map(([check, , paths, verify, summary]) => ({
      check, paths: [...paths],
      evaluate(data) {
        if (verify(...paths.map((path) => code(data?.[path], path)))) return summary;
      },
    }));
}
