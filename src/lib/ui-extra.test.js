import { uiExtra } from "../../scripts/native-source/ui-extra.mjs";

const select = (title, ...paths) => uiExtra({ title, file_paths: paths });
const tabPath = "browser/ui/views/tabs/brave_tab_container.cc";
const feature = "components/extension_malware_blocklist/common/features.cc";
const featureTitle = "Enable enhanced malicious extension blocking by default";

test("source rules require the relevant title and the complete set of expected paths", () => {
  expect(select(featureTitle, feature + ".bak")).toEqual([]);
  expect(select("Update blocklist diagnostics", feature)).toEqual([]);
  expect(select("Add PeekControllerImpl to host a Peek in the active tab", "browser/ui/peek/peek_controller_impl.cc")).toEqual([]);
  expect(select("Account flows inherit FlowBase", "components/brave_account/flows/flow_base.h")).toEqual([]);
  expect(select("Scroll the active tab only when unlocked", tabPath)).toHaveLength(1);
  expect(select("Update the active tab tooltip", tabPath)).toEqual([]);
});

test("feature defaults require the exact declaration outside comments and string literals", () => {
  const [rule] = select(featureTitle, feature);
  const code = "namespace extension_malware_blocklist::features {\n BASE_FEATURE(kExtensionMalwareBlocklist, base::FEATURE_ENABLED_BY_DEFAULT);\n}";
  const run = (text) => rule.evaluate({ [feature]: text });
  expect(run(code.replace("BASE_FEATURE", "/* note */ BASE_FEATURE"))).toMatch(/enabled by default/);
  for (const bad of [undefined, "#if 0\n" + code + "\n#endif", "/* " + code + " */", code.replace("BASE_FEATURE", "// BASE_FEATURE"),
    '"' + code.replaceAll("\n", " ") + '"', code.replace("ENABLED", "DISABLED"), code.replace("kExtension", "OtherkExtension")]) {
    expect(run(bad)).toBeUndefined();
  }
});

test("both margin comparisons must feed the layout manager invalidation", () => {
  const path = "browser/ui/views/frame/brave_tab_strip_region_view.cc";
  const [rule] = select("Recompute flex allocation when margins change", path);
  const code = [
    "void BraveHorizontalTabStripRegionView::UpdateTabStripMargin() {",
    "  const auto old_tab_strip_margins = GetInsetsProperty(tab_strip_, views::kMarginsKey);",
    "  const auto old_scroll_button_margins = GetInsetsProperty(tab_scroll_next_button_, views::kMarginsKey);",
    "  UpdateTrailingScrollButtonMargin(vertical_tabs);",
    "  if (old_tab_strip_margins != GetInsetsProperty(tab_strip_, views::kMarginsKey) ||",
    "      old_scroll_button_margins != GetInsetsProperty(tab_scroll_next_button_, views::kMarginsKey)) {",
    "    GetLayoutManager()->InvalidateLayout();",
    "  }",
    "}",
  ].join("\n");
  expect(rule.evaluate({ [path]: code })).toContain("This source check does not measure tab widths.");
  for (const bad of [code.replace("||", "&&"), code.replace("!=", "=="), code.replace("InvalidateLayout", "Layout")]) {
    expect(rule.evaluate({ [path]: bad })).toBeUndefined();
  }
});

test("the unlocked scroll must follow layout and validate the model index", () => {
  const [rule] = select("Don't scroll to active tab while layout is locked", tabPath);
  const code = [
    "void BraveTabContainer::OnUnlockLayout() {",
    "  layout_locked_ = false; InvalidateIdealBounds(); PreferredSizeChanged(); CompleteAnimationAndLayout();",
    "  if (GetScrollDirection()) { if (auto active_index = controller_->GetActiveIndex();",
    "    active_index && controller_->IsValidModelIndex(*active_index)) { ScrollTabToBeVisible(GetTabAtModelIndex(*active_index)); } }",
    "}",
    "void BraveTabContainer::SetActiveTab() {",
    "  if (GetScrollDirection() && !layout_locked_ && new_active_index.has_value()) {",
    "    ScrollTabToBeVisible(GetTabAtModelIndex(*new_active_index));",
    "  }",
    "}",
  ].join("\n");
  expect(rule.evaluate({ [tabPath]: code })).toContain("This source check does not run session restore.");
  for (const bad of [code.replace("!layout_locked_", "layout_locked_"), code.replace("IsValidModelIndex", "IsValid"),
    code.replace("CompleteAnimationAndLayout();", "")]) expect(rule.evaluate({ [tabPath]: bad })).toBeUndefined();
});

test("a deferred PDF callback must post the readiness task and recheck contents", () => {
  const path = "browser/ai_chat/pdf_text_extractor.cc";
  const [rule] = select("Defer PDF text extraction until after load", path);
  const code = [
    "pdf_helper->RegisterForDocumentLoadComplete(base::BindOnce(&PdfTextExtractor::OnDocumentLoadComplete, weak_ptr_factory_.GetWeakPtr()));",
    "void PdfTextExtractor::OnDocumentLoadComplete() { base::SequencedTaskRunner::GetCurrentDefault()->PostTask(",
    "FROM_HERE, base::BindOnce(&PdfTextExtractor::OnDocumentReady, weak_ptr_factory_.GetWeakPtr())); }",
    "void PdfTextExtractor::OnDocumentReady() { if (!GetWebContents()) { return; } ExtractTextFromLoadedPdf(*GetWebContents(), handler); }",
  ];
  const source = code.join("\n");
  expect(rule.evaluate({ [path]: source })).toMatch(/separate task/);
  for (const bad of [source.replace("PostTask", "Run"), source.replace("!GetWebContents", "GetWebContents"),
    [code[0], code[3], code[1], code[2]].join("\n")]) expect(rule.evaluate({ [path]: bad })).toBeUndefined();
});

test("account flows check nine inherited constructors and one explicit delegation", () => {
  const dir = "components/brave_account/flows/";
  const files = {
    [dir + "flow_base.h"]: [
      "auto slot = in_flight_.emplace(in_flight_.end());",
      "*slot = SendCallerOwnedRequest<Endpoint>(callback.Then(base::BindOnce(&FlowBase::RemoveRequestHandle, weak_factory_.GetWeakPtr(), slot)));",
      "std::list<endpoint_client::RequestHandle> in_flight_;",
      "base::WeakPtrFactory<FlowBase> weak_factory_{this};",
    ].join("\n"),
    [dir + "update_email.h"]: "class UpdateEmail : public FlowBase { public: UpdateEmail(); };",
    [dir + "update_email.cc"]: "UpdateEmail::UpdateEmail() : FlowBase(account_state_prefs, std::move(url_loader_factory), encryptor) { ScheduleRequest(); }",
  };
  for (const name of ["cancel_verification", "change_password", "delete_account", "get_service_token", "login",
    "log_out", "register", "resend_verification_email", "reset_password"]) {
    const className = name.split("_").map((word) => word[0].toUpperCase() + word.slice(1)).join("");
    files[dir + name + ".h"] = "class " + className + " : public FlowBase { public: using FlowBase::FlowBase; };";
  }
  const [rule] = select("Account flows inherit FlowBase", ...Object.keys(files));
  expect(rule.evaluate(files)).toMatch(/Nine account flows/);
  for (const path of Object.keys(files)) expect(rule.evaluate({ ...files, [path]: "" })).toBeUndefined();
  const login = dir + "login.h";
  expect(rule.evaluate({ ...files, [login]: files[login] + " // WeakPtrFactory" })).toBeTruthy();
  expect(rule.evaluate({ ...files, [login]: files[login].replace("};", "base::WeakPtrFactory<Login> instance; };") })).toBeUndefined();
});

test("workspace file connection headers and file fetch policies are checked independently", () => {
  const path = "components/ai_chat/resources/leo_workspace/leo_workspace_view_sw.ts";
  const [header] = select("Add Connection-Allowlist header when serving generated files", path);
  const [policy] = select("Allow workspace files to fetch other workspace files", path);
  const code = [
    'const kFileContentSecurityPolicy = [ "connect-src \'self\'", ].join(\'; \')',
    "const kFileConnectionAllowlist = '(response-origin);webrtc=block;redirects=block'",
    "self.addEventListener('fetch', (event) => {",
    "  filePath = decodeURIComponent(url.pathname.slice(1))",
    "  event.respondWith(requestFileFromParent(filePath).then((response) => {",
    "    response.headers.set('Content-Security-Policy', kFileContentSecurityPolicy,)",
    "    response.headers.set('Connection-Allowlist', kFileConnectionAllowlist)",
    "    return response",
    "  }))",
    "})",
  ].join("\n");
  expect(header.evaluate({ [path]: code })).toMatch(/Connection-Allowlist/);
  expect(policy.evaluate({ [path]: code })).toMatch(/same-origin/);
  const missingHeader = { [path]: code.replace("response.headers.set('Connection-Allowlist'", "// response.headers.set('Connection-Allowlist'") };
  expect(header.evaluate(missingHeader)).toBeUndefined();
  expect(policy.evaluate(missingHeader)).toBeTruthy();
  const missingPolicy = { [path]: code.replace("connect-src", "img-src") };
  expect(policy.evaluate(missingPolicy)).toBeUndefined();
  expect(header.evaluate(missingPolicy)).toBeTruthy();
});
