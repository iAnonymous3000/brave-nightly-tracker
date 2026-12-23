// Match ordered source fragments, never executing upstream text. Keep each
// literal as one token so a commented line or quoted snippet cannot stand in
// for real code. This inspects declarations, not compiled behavior.
function tokens(source) {
  const parts = source.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\])*\x60|\w+|::|->|&&|\|\||==|!=|=>|\S/g) ?? [];
  return "\0" + parts.filter((s) => !s.startsWith("//") && !s.startsWith("/*")).join("\0") + "\0";
}

function matches(source, required, forbidden) {
  if (!source || source.includes("\0") || source.includes('R"') || /^\s*#\s*if\s+0\b/m.test(source)) return false;
  const code = tokens(source);
  if (forbidden && code.includes(tokens(forbidden))) return false;
  let offset = 0;
  for (const fragment of required) {
    const expected = tokens(fragment);
    const index = code.indexOf(expected, offset);
    if (index < 0) return false;
    offset = index + expected.length - 1;
  }
  return true;
}

const views = "browser/ui/views/";
const chrome = "chromium_src/chrome/browser/";
const extensions = "browser/ui/android/extensions/java/src/org/chromium/brave/browser/extensions/";
const ai = "browser/ai_chat/";
const recap = "ios/browser/ui/webui/";
const account = "components/brave_account/";
const flows = account + "flows/";
const fileWorker = "components/ai_chat/resources/leo_workspace/leo_workspace_view_sw.ts";
const inherited = ["CancelVerification", "ChangePassword", "DeleteAccount", "GetServiceToken", "Login",
  "LogOut", "Register", "ResendVerificationEmail", "ResetPassword"];
const checks = [
  {
    check: "tab-flex-margins", title: /flex.*margin|margin.*flex/i,
    inputs: [[views + "frame/brave_tab_strip_region_view.cc", [
      "void BraveHorizontalTabStripRegionView::UpdateTabStripMargin() {",
      "const auto old_tab_strip_margins = GetInsetsProperty(tab_strip_, views::kMarginsKey);",
      "const auto old_scroll_button_margins = GetInsetsProperty(tab_scroll_next_button_, views::kMarginsKey);",
      "UpdateTrailingScrollButtonMargin(vertical_tabs); if (old_tab_strip_margins != GetInsetsProperty(tab_strip_, views::kMarginsKey) || "
        + "old_scroll_button_margins != GetInsetsProperty(tab_scroll_next_button_, views::kMarginsKey)) { GetLayoutManager()->InvalidateLayout(); }",
    ]]],
    summary: "The tab strip compares both the strip and scroll button margins before invalidating its layout manager. This source check does not measure tab widths.",
  },
  {
    check: "active-tab-scroll", title: /scroll.*active tab.*lock/i,
    inputs: [[views + "tabs/brave_tab_container.cc", [
      "void BraveTabContainer::OnUnlockLayout()",
      "layout_locked_ = false; InvalidateIdealBounds(); PreferredSizeChanged(); CompleteAnimationAndLayout();",
      "if (GetScrollDirection()) { if (auto active_index = controller_->GetActiveIndex(); active_index && controller_->IsValidModelIndex(*active_index)) { "
        + "ScrollTabToBeVisible(GetTabAtModelIndex(*active_index)); } }",
      "void BraveTabContainer::SetActiveTab(",
      "if (GetScrollDirection() && !layout_locked_ && new_active_index.has_value()) { ScrollTabToBeVisible(GetTabAtModelIndex(*new_active_index)); }",
    ]]],
    summary: "The active tab scroll checks the layout lock. Unlocking completes layout before scrolling to a valid active tab. This source check does not run session restore.",
  },
  {
    check: "workspace-restore", title: /workspace.*(?:test|restor|reopen)/i,
    inputs: [
      ["browser/workspaces/workspace_service.cc", [
        "params.omit_from_session_restore = kind == WindowKind::kWorkspace;",
        "BindWorkspaceToWindow(id, to_window); if (!commands->empty()) { RestoreWorkspaceIntoWindow(to_window, std::move(*commands)); } "
          + "SwapVisibleWindow(from_window, to_window);",
      ]],
      ["browser/workspaces/workspace_service_browsertest.cc", [
        "IN_PROC_BROWSER_TEST_F(WorkspaceServiceBrowserTest, ReopeningAClosedSpaceRestoresItsTabs) {",
        "tabs->CloseAllTabs(); destroyed.Wait(); ASSERT_FALSE(workspaces->GetWindowForWorkspace(workspace.id));",
        "workspaces->SwitchWindowToWorkspace(workspace.id, browser());", "ASSERT_EQ(restored->count(), 3)",
        "EXPECT_EQ(current_url(0), pinned_url); EXPECT_EQ(current_url(1), back_url); EXPECT_EQ(current_url(2), grouped_url);",
        "EXPECT_TRUE(restored->IsTabPinned(0));", "EXPECT_EQ(restored->active_index(), 1);",
        "EXPECT_EQ(history.GetEntryAtIndex(1)->GetURL(), forward_url);",
        "restored_group = restored->GetTabGroupForTab(2); ASSERT_TRUE(restored_group.has_value());",
      ]],
    ],
    summary: "Workspace restoration precedes the visible window swap. The reopening test asserts tab order, pinning, selection, history and grouping. This source check does not run the test.",
  },
  {
    check: "download-icon-color", title: /download.*(?:insecure|warning).*icon/i,
    inputs: [
      [chrome + "ui/views/download/bubble/download_toolbar_ui_controller.cc", [
        "return (model->GetInsecureDownloadStatus() == download::DownloadItem::InsecureDownloadStatus::BLOCK || "
          + "model->GetInsecureDownloadStatus() == download::DownloadItem::InsecureDownloadStatus::WARN);",
        "if (HasInsecureDownloads(browser_view)) { auto icon_color = browser_view->GetColorProvider()->GetColor(ui::kColorAlertMediumSeverityIcon);",
        "action_item->SetImage(ui::ImageModel::FromVectorIcon(vector_icons::kNotSecureWarningOldIcon, icon_color, icon_size));",
      ]],
      [chrome + "ui/views/toolbar/pinned_action_toolbar_button.cc", [
        "void BraveUpdateInsecureIconColor(",
        "const bool insecure = image.IsVectorIcon() && image.GetVectorIcon().vector_icon() == &vector_icons::kNotSecureWarningOldIcon;",
        "button->SetIconEnabledColorsOverride(insecure ? std::optional<SkColor>(image.GetVectorIcon().color().ResolveToSkColor(button->GetColorProvider())) : std::nullopt);",
      ]],
      ["patches/chrome-browser-ui-views-toolbar-pinned_action_toolbar_button.cc.patch", [
        "void PinnedActionToolbarButtonActionViewInterface::ActionItemChangedImpl(actions::ActionItem* action_item) { "
          + "+ BraveUpdateInsecureIconColor(action_view_, action_item); ButtonActionViewInterface::ActionItemChangedImpl(action_item);",
      ]],
    ],
    summary: "The toolbar patch applies the warning icon’s color before the base action update. The download button’s initial appearance was not rendered.",
  },
  {
    check: "peek-tab-switch", title: /\bpeek\b.*(?:per tab|tab switch)/i,
    inputs: [["browser/ui/peek/peek_controller_impl.cc", [
      "void PeekControllerImpl::OnTabStripModelChanged(",
      "if (selection.active_tab_changed()) { UpdateVisibility(); }",
      "return active_tab ? FindPeek(*active_tab) : nullptr;",
      "auto it = std::ranges::find_if(peeks_, [&](const auto& p) { return &p->source_tab() == &source_tab; });",
      "void PeekControllerImpl::UpdateVisibility() { Peek* active_peek = GetActivePeek(); for (const auto& peek : peeks_) { "
        + "if (peek.get() != active_peek) { peek->Hide(); } } if (active_peek) { active_peek->Show(false); } }",
    ]]],
    summary: "Peek looks up previews by source tab. Its tab change handler hides inactive previews and shows the active one. State retention was not observed.",
  },
  {
    check: "windows-frame-border", title: /(?:border|outline).*windows|windows.*(?:border|outline)/i,
    inputs: [[views + "frame/brave_browser_frame_view_win.cc", [
      "constexpr int kFrameBorderOutlineThickness = 1;",
      "bool BraveBrowserFrameViewWin::ShouldReserveTopBorderOutline(bool restored) const { if ((browser_widget()->IsFullscreen() || IsMaximized()) && !restored) { return false; }",
      "vtc->ShouldShowBraveVerticalTabs()) { return !vtc->ShouldShowWindowTitleForVerticalTabs(); } return GetClientFrameElementInfo().tabstrip_preferred_height > 0;",
      "int BraveBrowserFrameViewWin::FrameTopBorderThickness(bool restored) const { if (ShouldReserveTopBorderOutline(restored)) { return kFrameBorderOutlineThickness; }",
    ]]],
    summary: "Windows frame code reserves a one-unit top inset in eligible restored layouts and checks maximized and fullscreen states. No window geometry was measured.",
  },
  {
    check: "web-panel-load", title: /(?:web\s*panel|panel url).*insert/i,
    inputs: [["browser/ui/sidebar/sidebar_web_panel_controller.cc", [
      "void SidebarWebPanelController::OpenWebPanel(", "content::NavigationController::LoadURLParams load_url_params(item.url);",
      "nav_params.contents_to_insert = std::move(web_contents); Navigate(&nav_params); "
        + "if (!nav_params.navigated_or_inserted_contents.get()) { return; } panel_contents_ = nav_params.navigated_or_inserted_contents.get(); "
        + "panel_item_ = item; state_ = State::kOpen; GetMultiContentsView()->SetWebPanelContents(panel_contents_, animate); "
        + "panel_contents_->GetController().LoadURLWithParams(load_url_params);",
    ]]],
    summary: "The web panel code inserts tab contents and checks the navigation result before calling the URL loader. Tab initialization was not exercised.",
  },
  {
    check: "side-panel-popup", title: /side panel.*popup|popup.*side panel/i,
    inputs: [
      [chrome + "ui/extensions/extension_side_panel_utils.cc", [
        "bool ShowsSidePanelAsPopup(BrowserWindowInterface* browser_window) { #if BUILDFLAG(IS_ANDROID) return browser_window && !SidePanelUI::From(browser_window);",
        "if (!ShowsSidePanelAsPopup(browser_window)) { return false; }",
        "if (!active_tab || active_tab->GetContents() != web_contents) { return true; }",
        "if (ExtensionActionViewModel* const action = GetAction(*browser_window, extension_id)) { action->ShowSidePanelAsPopup(); }",
      ]],
      [extensions + "BraveExtensionPopupSheet.java", [
        "mIsSidePanel = BraveExtensionPopupBounds.isSidePanel(webContents);",
        "int minWidthDp = mIsSidePanel ? mBoundsWidthDp : mFillWidth ? mFillWidthDp : 0;",
        "mIsSidePanel || mFillHeight ? mBoundsMaxHeightDp : 0, mBoundsMaxHeightDp);",
      ]],
      [extensions + "BraveSidePanelPopupFitter.java", [
        "if (!BraveExtensionPopupBounds.isSidePanel(webContents)) { return; }",
        "int heightDp = Math.min(MAX_HEIGHT_DP, (int) ((mVisibleFrame.bottom - mLocation[1]) / density));",
        "BraveExtensionPopupBounds.set(mWebContents, widthDp, widthDp, heightDp, heightDp);",
      ]],
    ],
    summary: "The Android side panel fallback checks the active tab before requesting a popup. Its tablet fitter caps height using the visible frame. No device layout was checked.",
  },
  {
    check: "pdf-text-defer", title: /pdf.*(?:extract|load).*(?:load|defer)|defer.*pdf.*extract/i,
    inputs: [[ai + "pdf_text_extractor.cc", [
      "pdf_helper->RegisterForDocumentLoadComplete(base::BindOnce(&PdfTextExtractor::OnDocumentLoadComplete, weak_ptr_factory_.GetWeakPtr()));",
      "void PdfTextExtractor::OnDocumentLoadComplete() { base::SequencedTaskRunner::GetCurrentDefault()->PostTask("
        + "FROM_HERE, base::BindOnce(&PdfTextExtractor::OnDocumentReady, weak_ptr_factory_.GetWeakPtr())); }",
      "void PdfTextExtractor::OnDocumentReady() { if (!GetWebContents()) { return; } ExtractTextFromLoadedPdf(*GetWebContents(),",
    ]]],
    summary: "The PDF load callback posts a separate task. That task checks for web contents before requesting text. Actual callback timing was not observed.",
  },
  {
    check: "leo-os-notifications", title: /(?:ai chat|leo).*completion.*notification/i,
    inputs: [
      [ai + "ai_chat_notification_helper.cc", [
        "void AIChatNotificationHelper::ShowCompletionNotification(",
        "const std::string notification_id = GetAIChatNotificationId(conversation_uuid);",
        "needs_approval ? IDS_AI_CHAT_NOTIFICATION_BODY_NEEDS_APPROVAL : IDS_AI_CHAT_NOTIFICATION_BODY",
        "display_service->Display(NotificationHandler::Type::AI_CHAT, *notification, nullptr);",
      ]],
      [chrome + "notifications/notification_display_service_impl.cc", [
        "#if BUILDFLAG(ENABLE_AI_CHAT) && !BUILDFLAG(IS_ANDROID) service.AddNotificationHandler(NotificationHandler::Type::AI_CHAT, "
          + "std::make_unique<ai_chat::AIChatNotificationHandler>()); #endif",
      ]],
      ["components/ai_chat/core/common/features.cc", [
        "BASE_FEATURE(kAIChatCompletionNotifications, base::FEATURE_ENABLED_BY_DEFAULT);",
      ]],
    ],
    summary: "The completion notification feature defaults on in source. Non-Android chat builds register a handler and select separate approval text. OS delivery was not tested.",
  },
  {
    check: "ios-recap-controller", title: /ios.*recap.*webui/i,
    inputs: [
      [recap + "brave_web_ui_controller_factory.mm", [
        "NewRegularProfileOnlyWebUIIOS(WebUIIOS* web_ui, const GURL& url) { if (web_ui->GetWebState()->GetBrowserState()->IsOffTheRecord()) { "
          + "return nullptr; } return std::make_unique<T>(web_ui, url); }",
        "if (url_host == kBraveRecapHost && base::FeatureList::IsEnabled(brave_recap::features::kBraveRecap)) { return &NewRegularProfileOnlyWebUIIOS<BraveRecapUIIOS>;",
      ]],
      [recap + "brave_recap/brave_recap_ui_ios.mm", [
        "BraveRecapUIIOS::BraveRecapUIIOS(web::WebUIIOS* web_ui, const GURL& url)",
        "brave::CreateAndAddWebUIDataSource(web_ui, url.host(), kBraveRecapGenerated, IDR_BRAVE_RECAP_STATIC_BRAVE_RECAP_HTML);",
      ]],
    ],
    summary: "The iOS Recap controller registration checks the feature flag and excludes private profiles. The controller references the Recap HTML resource. Rendering was not tested.",
  },
  {
    check: "captcha-profile-filter", title: /captcha.*incognito|incognito.*captcha/i,
    inputs: [["browser/misc_metrics/captcha_metrics.cc", [
      "bool IsSupportedForProfile(Profile* profile) { return profile && (profile->IsRegularProfile() || profile->IsIncognitoProfile()); }",
      "Profile* profile = Profile::FromBrowserContext(web_contents->GetBrowserContext()); if (!IsSupportedForProfile(profile)) { return nullptr; }",
      "CaptchaMetrics::CreatePageLoadMetricsObserver(Profile* profile) { if (!IsSupportedForProfile(profile)) { return nullptr; }",
    ]]],
    summary: "The CAPTCHA observer setup uses a profile filter that accepts both regular and incognito profiles. No counters or reporting behavior were observed.",
  },
  {
    check: "extension-blocklist-default", title: /(?:malicious extension|extension.*blocklist).*default\s*$/i,
    inputs: [["components/extension_malware_blocklist/common/features.cc", [
      "namespace extension_malware_blocklist::features { BASE_FEATURE(kExtensionMalwareBlocklist, base::FEATURE_ENABLED_BY_DEFAULT); }",
    ]]],
    summary: "The extension blocklist feature is enabled by default in the source declaration. Component availability and enforcement were not tested.",
  },
  {
    check: "workspace-file-fetch", title: /workspace files?.*fetch/i,
    inputs: [[fileWorker, [
      "const kFileContentSecurityPolicy = [", '"connect-src \'self\'",', "].join('; ')",
      "self.addEventListener('fetch', (event) => {", "filePath = decodeURIComponent(url.pathname.slice(1))",
      "event.respondWith(requestFileFromParent(filePath).then((response) => { response.headers.set('Content-Security-Policy', kFileContentSecurityPolicy,)",
    ]]],
    summary: "The workspace file worker requests files from its parent and sets a policy allowing same-origin connections. Loading linked files was not tested.",
  },
  {
    check: "workspace-connection-header", title: /connection-allowlist.*(?:file|workspace)/i,
    inputs: [[fileWorker, [
      "const kFileConnectionAllowlist = '(response-origin);webrtc=block;redirects=block'",
      "self.addEventListener('fetch', (event) => {", "requestFileFromParent(filePath).then((response) => {",
      "response.headers.set('Connection-Allowlist', kFileConnectionAllowlist) return response",
    ]]],
    summary: "The workspace file response sets the Connection-Allowlist header using its declared response-origin policy. Browser enforcement was not tested.",
  },
  {
    check: "account-flow-ownership", title: /account.*(?:flowbase|weakptrfactory)/i,
    inputs: [
      [flows + "flow_base.h", [
        "auto slot = in_flight_.emplace(in_flight_.end()); *slot = SendCallerOwnedRequest<Endpoint>(",
        ".Then(base::BindOnce(&FlowBase::RemoveRequestHandle, weak_factory_.GetWeakPtr(), slot))",
        "std::list<endpoint_client::RequestHandle> in_flight_; base::WeakPtrFactory<FlowBase> weak_factory_{this};",
      ]],
      ...inherited.map((name) => [
        flows + name.replace(/[a-z][A-Z]/g, (pair) => pair[0] + "_" + pair[1]).toLowerCase() + ".h",
        ["class " + name + " : public FlowBase { public: using FlowBase::FlowBase;"], "WeakPtrFactory",
      ]),
      [flows + "update_email.h", ["class UpdateEmail : public FlowBase { public: UpdateEmail("], "WeakPtrFactory"],
      [flows + "update_email.cc", ["UpdateEmail::UpdateEmail(", ": FlowBase(account_state_prefs, std::move(url_loader_factory), encryptor) { ScheduleRequest(); }"]],
    ],
    summary: "Nine account flows inherit the base constructor and UpdateEmail calls it explicitly. Only the base header declares a weak pointer factory among those checked. Cancellation was not exercised.",
  },
  {
    check: "account-initializing-state", title: /account.*initializingstate/i,
    inputs: [
      [account + "brave_account_service.h", ["std::variant<InitializingState, LoggedOutState, LoggedInState> state_;"]],
      [account + "initializing_state.cc", [
        "void InitializingState::AddReceiver(mojo::PendingReceiver<mojom::Authentication> receiver) { pending_receivers_.push_back(std::move(receiver)); }",
        "InitializingState::TakeReceivers() { return std::exchange(pending_receivers_, {}); }",
      ]],
      [account + "brave_account_service.cc", [
        "std::visit([&](auto& state) { state.AddReceiver(std::move(pending_receiver)); }, state_);",
        "auto receivers = std::visit([](auto& state) { return state.TakeReceivers(); }, state_); auto& new_state = state_.emplace<State>(",
        "for (auto& receiver : receivers) { new_state.AddReceiver(std::move(receiver)); }",
        "case mojom::AccountState::Tag::kLoggedOut: return ensure_state_fn.operator()<LoggedOutState>(); "
          + "case mojom::AccountState::Tag::kLoggedIn: return ensure_state_fn.operator()<LoggedInState>();",
      ]],
    ],
    summary: "Account initialization queues pending connections. The service transfers them to the selected logged-in or logged-out state. Live connection timing was not tested.",
  },
];

export function uiExtra(pr) {
  return checks.filter(({ title, inputs }) => title.test(pr.title) && inputs.every(([path]) => pr.file_paths.includes(path)))
    .map(({ check, inputs, summary }) => ({
      check,
      paths: inputs.map(([path]) => path),
      evaluate(data) {
        if (inputs.every(([path, required, forbidden]) => matches(data[path], required, forbidden))) return summary;
      },
    }));
}
