import { privacyRules } from "../../scripts/native-source/privacy.mjs";

// Minimal source excerpts exercise the matcher without downloading or running
// browser code. Every file must contribute a specific, uncommented condition.
function check(title, id, files) {
  const pr = { title, file_paths: Object.keys(files) };
  const rules = privacyRules(pr);
  expect(rules.map((r) => r.check)).toEqual([id]);
  const [rule] = rules;
  expect(rule.evaluate(files)).toMatch(/No |not |were not /);
  expect(privacyRules({ ...pr, title: "Update build inputs" })).toEqual([]);
  for (const path of pr.file_paths) {
    expect(privacyRules({ ...pr, file_paths: pr.file_paths.filter((p) => p !== path) })).toEqual([]);
    const remove = (text) => expect(rule.evaluate({ ...files, [path]: text })).toBeUndefined();
    remove(undefined);
    remove(files[path].split("\n").map((line) => "// " + line).join("\n"));
    remove(files[path] + "\n" + files[path]);
    if (!path.endsWith(".patch")) {
      remove('R"stub(' + files[path] + ')stub"');
      remove("#if 0\n" + files[path] + "\n#endif");
    }
  }
  return (path, token) => {
    expect(files[path]).toContain(token);
    expect(rule.evaluate({ ...files, [path]: files[path].replace(token, "other") })).toBeUndefined();
  };
}

test("picker rules require both the validation and its call on each platform", () => {
  const desktop = "browser/cosmetic_filters/cosmetic_filters_tab_helper.cc";
  const ios = "ios/browser/brave_shields/element_picker/element_picker_javascript_feature.mm";
  const reject = check("Reject scriptlet rules from the element picker", "picker-validation", {
    [desktop]: String.raw`bool IsValidFilterText(std::string_view selector) {
        if (!base::IsStringUTF8(selector)) { return false; }
        if (selector.contains('\n')) { return false; }
        if (base::TrimWhitespaceASCII(selector, base::TRIM_LEADING) .starts_with("+js(")) { return false; }
        return true;
      }
      void CosmeticFiltersTabHelper::AddSiteCosmeticFilter() {
        if (IsValidFilterText(filter)) {
          const auto host = sender_rfh.GetLastCommittedOrigin().host();
          g_brave_browser_process->ad_block_service()->AddUserCosmeticFilter( host + "##" + filter);
        }
      }`,
    [ios]: String.raw`bool IsValidFilterText(std::string_view selector) {
        return base::IsStringUTF8(selector) && selector.find_first_of("\r\n") == std::string_view::npos
          && !base::TrimWhitespaceASCII(selector, base::TRIM_LEADING) .starts_with("+js(");
      }
      void ElementPickerJavaScriptFeature::ScriptMessageReceivedWithReply() {
        if (*request_type == kRequestAddCosmeticFilter) {
          if (!selector || !IsValidFilterText(*selector)) { std::move(callback).Run(nullptr, nil); return; }
          tab_helper->AddCosmeticFilter(*selector, frame_url);
        }
      }`,
  });
  reject(desktop, "TRIM_LEADING");
  reject(desktop, "IsValidFilterText(filter)");
  reject(ios, "find_first_of");
  reject(ios, "!IsValidFilterText(*selector)");
});

test("PSST checks the scheme and matched rule at navigation", () => {
  const path = "browser/psst/psst_tab_web_contents_observer.cc";
  const reject = check("[PSST] validate next_url scheme and origin", "psst-navigation", {
    [path]: `bool IsPsstAllowedScheme() { return url.SchemeIs(url::kHttpsScheme) || url.SchemeIs(url::kHttpScheme); }
      void PsstTabWebContentsObserver::OnPolicyScriptResult() {
        if (next_url.has_value() && next_url->is_valid() && IsPsstAllowedScheme(next_url.value())
            && rule->ShouldInsertScript(next_url.value())) {
          Log(mojom::PsstLogLevel::kInfo, base::StrCat({"next step", next_url->path()}));
          web_contents()->GetController().LoadURL( next_url.value(), content::Referrer(), ui::PAGE_TRANSITION_LINK, std::string());
        }
      }`,
  });
  reject(path, "kHttpsScheme");
  reject(path, "IsPsstAllowedScheme(next_url.value())");
  reject(path, "rule->ShouldInsertScript");
  reject(path, "LoadURL");
});

test("De-AMP and Debounce both account for traversal and reload", () => {
  const deamp = "components/de_amp/browser/de_amp_body_handler.cc";
  const debounce = "components/debounce/content/browser/debounce_navigation_throttle.cc";
  const reject = check("De-AMP history.back()", "history-redirect", {
    [deamp]: `bool DeAmpBodyHandler::OpenCanonicalURL() {
      const bool is_history_traversal_or_reload = entry == contents->GetController().GetPendingEntry()
        && ((entry->GetTransitionType() & ui::PAGE_TRANSITION_FORWARD_BACK)
        || ui::PageTransitionCoreTypeIs(entry->GetTransitionType(), ui::PAGE_TRANSITION_RELOAD));
      const bool is_renderer_initiated = request_.request_initiator.has_value() || is_history_traversal_or_reload;
      content::OpenURLParams params( new_url, ui::PAGE_TRANSITION_CLIENT_REDIRECT, is_renderer_initiated);
    }`,
    [debounce]: `DebounceNavigationThrottle::MaybeRedirect() {
      const ui::PageTransition page_transition = navigation_handle()->GetPageTransition();
      const bool is_history_traversal_or_reload = (page_transition & ui::PAGE_TRANSITION_FORWARD_BACK)
        || ui::PageTransitionCoreTypeIs(page_transition, ui::PAGE_TRANSITION_RELOAD);
      if (!params.is_renderer_initiated && is_history_traversal_or_reload) { params.is_renderer_initiated = true; }
    }`,
  });
  reject(deamp, "GetPendingEntry");
  reject(deamp, "PAGE_TRANSITION_RELOAD");
  reject(debounce, "PAGE_TRANSITION_FORWARD_BACK");
  reject(debounce, "params.is_renderer_initiated = true");
});

test("Tor auth policy requires actual patch additions in the right hunks", () => {
  const source = "chromium_src/services/network/network_context.cc";
  const patch = "patches/services-network-network_context.cc.patch";
  const reject = check("Basic and Digest HTTP auth in Tor windows", "tor-auth-policy", {
    [source]: `void RestrictHttpAuthSchemesForTor() {
      preferences.SetAllowedSchemes(base::flat_set<std::string>( {net::kBasicAuthScheme, net::kDigestAuthScheme}));
      preferences.set_http_auth_scheme_filter(base::BindRepeating( [](const url::SchemeHostPort&, net::HttpAuth::Target) { return false; }));
    }`,
    [patch]: `+++ b/services/network/network_context.cc
@@ -1,0 +1,2 @@ NetworkContext::NetworkContext(
+  url_request_context_->set_tor_mode(
+      ToURLRequestContextTorMode(params_->tor_mode));
@@ -2,0 +4,5 @@ void NetworkContext::OnHttpAuthDynamicParamsChanged(
+  }();
+  if (url_request_context_->tor_mode() ==
+      net::URLRequestContext::TorMode::kEnabled) {
+    RestrictHttpAuthSchemesForTor(http_auth_merged_preferences_);
+  }`,
  });
  reject(source, "kDigestAuthScheme");
  reject(patch, "OnHttpAuthDynamicParamsChanged");
  reject(patch, "+    RestrictHttpAuthSchemesForTor");
  reject(patch, "TorMode::kEnabled");
});

test("Shields assigns document values before and after eligible commits", () => {
  const path = "components/brave_shields/content/browser/shields_settings_origin.cc";
  const reject = check("Shields settings origin of each document", "shields-document", {
    [path]: `bool ShouldTrack() { return handle->IsInOutermostMainFrame() && !handle->IsSameDocument() && !handle->IsPageActivation(); }
      void ShieldsSettingsOrigin::OnReadyToCommitNavigation() {
        if (!ShouldTrack(handle)) { return; }
        const DocumentValues& values = GetOrCreateCommitValues(*handle);
        content::RenderFrameHost* render_frame_host = handle->GetRenderFrameHost();
        if (render_frame_host && render_frame_host->GetGlobalId() != handle->GetPreviousRenderFrameHostId()) {
          SetForDocument(render_frame_host, values.key, values.opener);
        }
      }
      void ShieldsSettingsOrigin::OnNavigationFinished() {
        if (!ShouldTrack(handle) || !handle->HasCommitted()) { return; }
        content::RenderFrameHost* render_frame_host = handle->GetRenderFrameHost();
        if (!DocumentSettingsOrigin::GetForCurrentDocument(render_frame_host)) {
          const DocumentValues& values = GetOrCreateCommitValues(*handle);
          DocumentSettingsOrigin::CreateForCurrentDocument(render_frame_host, values.key, values.opener);
        }
      }`,
  });
  reject(path, "IsSameDocument");
  reject(path, "SetForDocument");
  reject(path, "HasCommitted");
  reject(path, "CreateForCurrentDocument");
});

test("Speedreader checks the request and the response against the navigation", () => {
  const tab = "browser/ui/speedreader/speedreader_tab_helper.cc";
  const producer = "components/speedreader/speedreader_distilled_page_producer.cc";
  const reject = check("Reader mode redirect", "reader-content", {
    [tab]: `bool SpeedreaderTabHelper::IsPageContentFor() {
      return !single_show_content_.empty() && single_show_content_navigation_id_ == navigation_id
        && url.GetWithoutRef() == single_show_content_url_.GetWithoutRef();
    }`,
    [producer]: `SpeedreaderDistilledPageProducer::MaybeCreate() {
      if (!speedreader_delegate || !navigation_id || !speedreader_delegate->IsPageContentFor(*navigation_id, request_url)) { return nullptr; }
    }
    bool SpeedreaderDistilledPageProducer::ShouldProcess() {
      return speedreader_delegate_ && speedreader_delegate_->IsPageContentFor(navigation_id_, response_url);
    }`,
  });
  reject(tab, "single_show_content_navigation_id_");
  reject(tab, "single_show_content_url_");
  reject(producer, "request_url");
  reject(producer, "response_url");
});

test("Tor uses the site and a fallback in proxy authorization", () => {
  const path = "net/proxy_resolution/proxy_config_service_tor.cc";
  const reject = check("Circuit key for proxy resolution", "tor-circuit-key", {
    [path]: `std::string SiteHost() { return site.GetURL().GetHost(); }
      static std::string GetCircuitKey() {
        std::string key = SiteHost(site);
        if (!key.empty()) { return key; }
        if (site.opaque()) {
          if (precursor.IsValid()) { key = SiteHost(SchemefulSite(precursor.GetURL())); if (!key.empty()) { return key; } }
        }
      }
      std::string AnonymizationKeyToString() {
        auto schemeful_site = key.GetTopFrameSite(); return TorCircuitSiteHelper::GetCircuitKey(*schemeful_site);
      }
      void ProxyConfigServiceTor::SetProxyAuthorization() {
        std::string username = AnonymizationKeyToString(key);
        if (username.empty()) { username = base::HexEncode(crypto::RandBytesAsVector(kTorPasswordLength)); }
        host_port_pair.set_username(username);
      }`,
  });
  reject(path, "SiteHost(site)");
  reject(path, "precursor.GetURL");
  reject(path, "username.empty()");
  reject(path, "set_username");
});

test("Shred enumerates explicit settings and de-duplicates against saved startup entries", () => {
  const settings = "components/brave_shields/core/browser/brave_shields_settings_service.cc";
  const delegate = "browser/ephemeral_storage/brave_ephemeral_storage_service_delegate.cc";
  const service = "components/ephemeral_storage/ephemeral_storage_service.cc";
  const reject = check('Shred sites opened via "Preview page"', "shred-startup", {
    [settings]: `BraveShieldsSettingsService::GetUrlsWithAutoShredMode() {
      if (setting.primary_pattern.MatchesAllHosts()) { continue; }
      if (AutoShredSetting::FromValue(setting.setting_value) != mode) { continue; }
      if (GURL url(setting.primary_pattern.ToRepresentativeUrl()); url.is_valid()) { urls.push_back(std::move(url)); }
    }`,
    [delegate]: `BraveEphemeralStorageServiceDelegate::GetCleanupOnStartupUrls() {
      const auto ephemeral_domains_to_skip = GetEphemeralDomainsToCleanOnAppClose();
      for (const auto& url : shields_settings_service_->GetUrlsWithAutoShredMode( brave_shields::mojom::AutoShredMode::APP_EXIT)) {
        const auto ephemeral_domain = net::URLToEphemeralStorageDomain(url);
        if (std::ranges::contains(ephemeral_domains_to_skip, ephemeral_domain)) { continue; }
        result.Append(base::Value(url.spec()));
      }
      return result;
    }`,
    [service]: `void EphemeralStorageService::CleanupOnStartup() {
      auto list_to_cleanup = delegate_->GetCleanupOnStartupUrls();
      for (const auto& url_to_cleanup : first_party_storage_areas_to_cleanup_on_startup_) {
        if (list_to_cleanup) { list_to_cleanup->EraseValue(base::Value(url.spec())); }
        CleanupFirstPartyStorageAreaAndBrowsingHistory(*delegate_, url, storage_partition_config);
      }
      if (list_to_cleanup) {
        for (const auto& url_to_cleanup : *list_to_cleanup) {
          CleanupFirstPartyStorageAreaAndBrowsingHistory(*delegate_, url, storage_partition_config);
        }
      }
    }`,
  });
  reject(settings, "MatchesAllHosts");
  reject(delegate, "APP_EXIT");
  reject(delegate, "ephemeral_domains_to_skip, ephemeral_domain");
  reject(service, "EraseValue");
});

test("redirect handling requires policy selection and request update", () => {
  const path = "browser/net/brave_proxying_url_loader_factory.cc";
  const reject = check("Query-filter redirects and cookies", "redirect-policy", {
    [path]: `net::RedirectInfo CreateRedirectInfo() {
      return net::RedirectInfo::ComputeRedirectInfo( original_request.method, original_request.url, original_request.site_for_cookies,
        original_request.update_first_party_url_on_redirect ? net::RedirectInfo::FirstPartyURLPolicy::UPDATE_URL_ON_REDIRECT
        : net::RedirectInfo::FirstPartyURLPolicy::NEVER_CHANGE_URL, false);
    }
    ContinueToBeforeRedirect(const net::RedirectInfo& redirect_info, int error_code) {
      deferred_redirect_url_ = redirect_info.new_url;
      target_client_->OnReceiveRedirect(redirect_info, std::move(current_response_head_));
      request_.UpdateOnRedirect(redirect_info);
    }`,
  });
  reject(path, "update_first_party_url_on_redirect");
  reject(path, "NEVER_CHANGE_URL");
  reject(path, "UpdateOnRedirect");
});
