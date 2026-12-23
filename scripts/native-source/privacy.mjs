// Match reviewed source fragments inside a unique function. No compilation,
// patch application, URL loading or other execution of release code.
const literals = new Set(['"+js("', '"##"', '"\\r\\n"', "'\\n'"]);
function normalize(text) {
  if (typeof text !== "string" || /^\s*#\s*if\s+0\b/m.test(text)) return "";
  const tokens = /R"(\w{0,16})\([\s\S]*?\)\1"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
  return text.replace(tokens, (part) => {
    if (part.startsWith("/")) return " ";
    return literals.has(part) ? part : '""';
  });
}

function contains(source, signature, ...parts) {
  const start = source.indexOf(signature);
  if (start < 0 || start !== source.lastIndexOf(signature)) return false;
  const open = source.indexOf("{", start);
  if (open < 0 || source.slice(start, open).includes(";")) return false;
  let depth = 1;
  for (let i = open + 1; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] !== "}" || --depth !== 0) continue;
    const body = source.slice(open, i + 1);
    if (/^\s*#/m.test(body)) return false;
    let rest = body.replace(/\s+/g, " ");
    for (const part of parts) {
      const index = rest.indexOf(part);
      if (index < 0) return false;
      rest = rest.slice(index + part.length);
    }
    return true;
  }
  return false;
}

function picker(desktop, ios) {
  const prefix = 'base::TrimWhitespaceASCII(selector, base::TRIM_LEADING) .starts_with("+js(")';
  const valid = "bool IsValidFilterText(";
  return contains(desktop, valid, "{ if (!base::IsStringUTF8(selector)) { return false; } "
    + "if (selector.contains('\\n')) { return false; } if (" + prefix + ") { return false; } return true; }")
    && contains(desktop, "void CosmeticFiltersTabHelper::AddSiteCosmeticFilter(",
      "if (IsValidFilterText(filter)) { const auto host = sender_rfh.GetLastCommittedOrigin().host(); "
      + 'g_brave_browser_process->ad_block_service()->AddUserCosmeticFilter( host + "##" + filter); }')
    && contains(ios, valid, '{ return base::IsStringUTF8(selector) && selector.find_first_of("\\r\\n") == std::string_view::npos && !'
      + prefix + "; }")
    && contains(ios, "void ElementPickerJavaScriptFeature::ScriptMessageReceivedWithReply(",
      "if (*request_type == kRequestAddCosmeticFilter) {",
      "if (!selector || !IsValidFilterText(*selector)) { std::move(callback).Run(nullptr, nil); return; } "
      + "tab_helper->AddCosmeticFilter(*selector, frame_url);");
}

function psst(source) {
  return contains(source, "bool IsPsstAllowedScheme(",
    "{ return url.SchemeIs(url::kHttpsScheme) || url.SchemeIs(url::kHttpScheme); }")
    && contains(source, "void PsstTabWebContentsObserver::OnPolicyScriptResult(",
      "if (next_url.has_value() && next_url->is_valid() && IsPsstAllowedScheme(next_url.value()) "
      + "&& rule->ShouldInsertScript(next_url.value())) { Log(mojom::PsstLogLevel::kInfo, "
      + 'base::StrCat({"", next_url->path()})); web_contents()->GetController().LoadURL( '
      + "next_url.value(), content::Referrer(), ui::PAGE_TRANSITION_LINK, std::string()); }");
}

function history(deamp, debounce) {
  return contains(deamp, "bool DeAmpBodyHandler::OpenCanonicalURL(",
    "const bool is_history_traversal_or_reload = entry == contents->GetController().GetPendingEntry() && "
    + "((entry->GetTransitionType() & ui::PAGE_TRANSITION_FORWARD_BACK) || "
    + "ui::PageTransitionCoreTypeIs(entry->GetTransitionType(), ui::PAGE_TRANSITION_RELOAD)); "
    + "const bool is_renderer_initiated = request_.request_initiator.has_value() || is_history_traversal_or_reload;",
    "content::OpenURLParams params( new_url,", "ui::PAGE_TRANSITION_CLIENT_REDIRECT, is_renderer_initiated);")
    && contains(debounce, "DebounceNavigationThrottle::MaybeRedirect(",
      "const ui::PageTransition page_transition = navigation_handle()->GetPageTransition(); "
      + "const bool is_history_traversal_or_reload = (page_transition & ui::PAGE_TRANSITION_FORWARD_BACK) || "
      + "ui::PageTransitionCoreTypeIs(page_transition, ui::PAGE_TRANSITION_RELOAD); "
      + "if (!params.is_renderer_initiated && is_history_traversal_or_reload) { params.is_renderer_initiated = true; }");
}

function torAuth(source, patch) {
  if (typeof patch !== "string" || !/^\+\+\+ b\/services\/network\/network_context\.cc$/m.test(patch)) return false;
  const hunks = patch.split(/^@@ .*? @@ /m).slice(1);
  function added(signature, expected) {
    const matches = hunks.filter((hunk) => hunk.startsWith(signature + "\n"));
    if (matches.length !== 1) return false;
    return matches[0].split("\n").filter((line) => line.startsWith("+")).map((line) => line.slice(1))
      .join(" ").replace(/\s+/g, " ").trim() === expected;
  }
  return contains(source, "void RestrictHttpAuthSchemesForTor(",
    "{ preferences.SetAllowedSchemes(base::flat_set<std::string>( {net::kBasicAuthScheme, net::kDigestAuthScheme})); "
    + "preferences.set_http_auth_scheme_filter(base::BindRepeating( [](const url::SchemeHostPort&, net::HttpAuth::Target) { return false; })); }")
    && added("NetworkContext::NetworkContext(", "url_request_context_->set_tor_mode( ToURLRequestContextTorMode(params_->tor_mode));")
    && added("void NetworkContext::OnHttpAuthDynamicParamsChanged(",
      "}(); if (url_request_context_->tor_mode() == net::URLRequestContext::TorMode::kEnabled) { "
      + "RestrictHttpAuthSchemesForTor(http_auth_merged_preferences_); }");
}

function shields(source) {
  return contains(source, "bool ShouldTrack(",
    "{ return handle->IsInOutermostMainFrame() && !handle->IsSameDocument() && !handle->IsPageActivation(); }")
    && contains(source, "void ShieldsSettingsOrigin::OnReadyToCommitNavigation(",
      "{ if (!ShouldTrack(handle)) { return; } const DocumentValues& values = GetOrCreateCommitValues(*handle); "
      + "content::RenderFrameHost* render_frame_host = handle->GetRenderFrameHost(); "
      + "if (render_frame_host && render_frame_host->GetGlobalId() != handle->GetPreviousRenderFrameHostId()) { "
      + "SetForDocument(render_frame_host, values.key, values.opener); } }")
    && contains(source, "void ShieldsSettingsOrigin::OnNavigationFinished(",
      "{ if (!ShouldTrack(handle) || !handle->HasCommitted()) { return; } "
      + "content::RenderFrameHost* render_frame_host = handle->GetRenderFrameHost(); "
      + "if (!DocumentSettingsOrigin::GetForCurrentDocument(render_frame_host)) { "
      + "const DocumentValues& values = GetOrCreateCommitValues(*handle); "
      + "DocumentSettingsOrigin::CreateForCurrentDocument(render_frame_host, values.key, values.opener); }");
}

function reader(tab, producer) {
  return contains(tab, "bool SpeedreaderTabHelper::IsPageContentFor(",
    "{ return !single_show_content_.empty() && single_show_content_navigation_id_ == navigation_id && "
    + "url.GetWithoutRef() == single_show_content_url_.GetWithoutRef(); }")
    && contains(producer, "SpeedreaderDistilledPageProducer::MaybeCreate(",
      "{ if (!speedreader_delegate || !navigation_id || !speedreader_delegate->IsPageContentFor(*navigation_id, request_url)) { return nullptr; }")
    && contains(producer, "bool SpeedreaderDistilledPageProducer::ShouldProcess(",
      "{ return speedreader_delegate_ && speedreader_delegate_->IsPageContentFor(navigation_id_, response_url); }");
}

function torCircuit(source) {
  return contains(source, "std::string SiteHost(", "{ return site.GetURL().GetHost(); }")
    && contains(source, "static std::string GetCircuitKey(",
      "{ std::string key = SiteHost(site); if (!key.empty()) { return key; } if (site.opaque()) {",
      "if (precursor.IsValid()) { key = SiteHost(SchemefulSite(precursor.GetURL())); if (!key.empty()) { return key; }")
    && contains(source, "std::string AnonymizationKeyToString(", "key.GetTopFrameSite();",
      "return TorCircuitSiteHelper::GetCircuitKey(*schemeful_site);")
    && contains(source, "void ProxyConfigServiceTor::SetProxyAuthorization(",
      "std::string username = AnonymizationKeyToString(key);",
      "if (username.empty()) { username = base::HexEncode(crypto::RandBytesAsVector(kTorPasswordLength)); }",
      "host_port_pair.set_username(username);");
}

function shred(settings, delegate, service) {
  const cleanup = "CleanupFirstPartyStorageAreaAndBrowsingHistory(*delegate_, url, storage_partition_config);";
  return contains(settings, "BraveShieldsSettingsService::GetUrlsWithAutoShredMode(",
    "if (setting.primary_pattern.MatchesAllHosts()) { continue; } "
    + "if (AutoShredSetting::FromValue(setting.setting_value) != mode) { continue; } "
    + "if (GURL url(setting.primary_pattern.ToRepresentativeUrl()); url.is_valid()) { urls.push_back(std::move(url)); }")
    && contains(delegate, "BraveEphemeralStorageServiceDelegate::GetCleanupOnStartupUrls(",
      "const auto ephemeral_domains_to_skip = GetEphemeralDomainsToCleanOnAppClose();",
      "for (const auto& url : shields_settings_service_->GetUrlsWithAutoShredMode( brave_shields::mojom::AutoShredMode::APP_EXIT)) { "
      + "const auto ephemeral_domain = net::URLToEphemeralStorageDomain(url); "
      + "if (std::ranges::contains(ephemeral_domains_to_skip, ephemeral_domain)) { continue; } "
      + "result.Append(base::Value(url.spec())); } return result;")
    && contains(service, "void EphemeralStorageService::CleanupOnStartup(",
      "auto list_to_cleanup = delegate_->GetCleanupOnStartupUrls();",
      "for (const auto& url_to_cleanup : first_party_storage_areas_to_cleanup_on_startup_) {",
      "if (list_to_cleanup) { list_to_cleanup->EraseValue(base::Value(url.spec())); } " + cleanup,
      "if (list_to_cleanup) { for (const auto& url_to_cleanup : *list_to_cleanup) {", cleanup);
}

function redirect(source) {
  return contains(source, "net::RedirectInfo CreateRedirectInfo(",
    "{ return net::RedirectInfo::ComputeRedirectInfo( original_request.method, original_request.url, original_request.site_for_cookies, "
    + "original_request.update_first_party_url_on_redirect ? net::RedirectInfo::FirstPartyURLPolicy::UPDATE_URL_ON_REDIRECT "
    + ": net::RedirectInfo::FirstPartyURLPolicy::NEVER_CHANGE_URL,")
    && contains(source, "ContinueToBeforeRedirect(const net::RedirectInfo& redirect_info,",
      "deferred_redirect_url_ = redirect_info.new_url; target_client_->OnReceiveRedirect(redirect_info, "
      + "std::move(current_response_head_)); request_.UpdateOnRedirect(redirect_info);");
}

const checks = [
  ["picker-validation", /scriptlet.*element picker/i,
    ["browser/cosmetic_filters/cosmetic_filters_tab_helper.cc", "ios/browser/brave_shields/element_picker/element_picker_javascript_feature.mm"], picker,
    "Desktop and iOS filter insertion paths check encoding, line breaks and the scriptlet prefix after trimming leading whitespace. No filter was saved."],
  ["psst-navigation", /\bpsst\b.*next_url.*scheme/i, ["browser/psst/psst_tab_web_contents_observer.cc"], psst,
    "The policy script handler checks URL validity, an HTTP or HTTPS scheme and the matched rule before navigation. No script ran."],
  ["history-redirect", /\bde-amp\b.*\bhistory\b/i,
    ["components/de_amp/browser/de_amp_body_handler.cc", "components/debounce/content/browser/debounce_navigation_throttle.cc"], history,
    "De-AMP and Debounce both include back, forward and reload transitions when setting the renderer initiation flag. Browser history was not exercised."],
  ["tor-auth-policy", /basic.*digest.*auth.*tor\b/i,
    ["chromium_src/services/network/network_context.cc", "patches/services-network-network_context.cc.patch"], torAuth,
    "The helper lists Basic and Digest only. The patch adds a Tor mode check and calls the helper on auth updates. Patch application and live authentication were not tested."],
  ["shields-document", /shields settings origin.*document/i, ["components/brave_shields/content/browser/shields_settings_origin.cc"], shields,
    "Shields assigns document values to a new frame before commit and fills missing values after a tracked navigation commits. No page was loaded."],
  ["reader-content", /reader mode.*redirect/i,
    ["browser/ui/speedreader/speedreader_tab_helper.cc", "components/speedreader/speedreader_distilled_page_producer.cc"], reader,
    "Reader mode compares the navigation ID and URL without its fragment at request and response checks. No service worker ran."],
  ["tor-circuit-key", /circuit key.*proxy resolution/i, ["net/proxy_resolution/proxy_config_service_tor.cc"], torCircuit,
    "Tor proxy setup looks up the site host and opaque site precursor, then generates a per-request username if the key is empty. No proxy connection was made."],
  ["shred-startup", /shred.*preview page/i, ["components/brave_shields/core/browser/brave_shields_settings_service.cc",
    "browser/ephemeral_storage/brave_ephemeral_storage_service_delegate.cc", "components/ephemeral_storage/ephemeral_storage_service.cc"], shred,
    "Startup cleanup enumerates app-exit Shred settings, skips domains handled at close and removes overlaps with the saved list. No data was cleared."],
  ["redirect-policy", /query-filter.*redirect.*cookies/i, ["browser/net/brave_proxying_url_loader_factory.cc"], redirect,
    "Redirect construction selects the first-party URL policy from the original request flag. The handler calls UpdateOnRedirect. Cookie behavior was not exercised."],
];

export function privacyRules(pr) {
  return checks.filter(([, title, paths]) => title.test(pr.title) && paths.every((path) => pr.file_paths.includes(path)))
    .map(([check, , paths, verify, summary]) => ({
      check, paths,
      evaluate(data) {
        if (verify(...paths.map((path) => path.endsWith(".patch") ? data[path] : normalize(data[path])))) return summary;
      },
    }));
}
