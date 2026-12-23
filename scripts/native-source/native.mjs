// Only compare reviewed snippets within a single, uniquely named method.
// A changed signature, duplicate method or conditional inside it needs review.
function code(source) {
  if (source.includes('R"') || /^\s*#\s*if\s+0\b/m.test(source)) return "";
  return source.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (part) => part.startsWith("/") ? "" : '""');
}

function method(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0 || start !== source.lastIndexOf(signature)) return "";
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    if (source[i] === "#") return "";
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i + 1).replace(/\s+/g, " ");
  }
  return "";
}

function checkPanel(source) {
  const open = method(source, "void SidebarWebPanelController::OpenWebPanel(");
  return open.includes("Navigate(&nav_params); if (!nav_params.navigated_or_inserted_contents.get()) { return; } "
    + "panel_contents_ = nav_params.navigated_or_inserted_contents.get(); panel_item_ = item; state_ = State::kOpen;")
    && open.indexOf("panel_contents_") > open.indexOf("Navigate(&nav_params);");
}

function checkPrefs(source) {
  const factory = "AdBlockPrefServiceFactory::";
  return method(source, factory + "GetBrowserContextToUse(") === factory
    + "GetBrowserContextToUse( content::BrowserContext* context) const { return GetBrowserContextOwnInstanceInIncognito(context); }"
    && method(source, factory + "BuildServiceInstanceForBrowserContext(").includes(
      "Profile* profile = Profile::FromBrowserContext(context); auto service = std::make_unique<AdBlockPrefService>( "
      + "profile->IsRegularProfile(), profile->GetPrefs(),");
}

function checkWallet(source) {
  return method(source, "void WalletPageHandler::OpenTab(") ===
    "void WalletPageHandler::OpenTab(const GURL& url) { if (!url.is_valid() || !url.SchemeIsHTTPOrHTTPS()) { return; } "
    + "auto* wc = webui_controller_->web_ui()->GetWebContents(); if (!wc) { return; } "
    + "content::OpenURLParams params( url, content::Referrer(), ui::mojom::WindowOpenDisposition::kNewForegroundTab, "
    + "ui::PageTransition::PAGE_TRANSITION_LINK, false); params.initiator_origin = url::Origin(); wc->OpenURL(params, {}); }";
}

function checkGeneration(source, header) {
  const handler = (name) => method(source, "void ConversationHandler::" + name + "(");
  return header.includes("uint64_t generation_loop_id_ = 0;")
    && handler("StopGenerationAndMaybeGetHumanEntry").includes("StopTask(); ++generation_loop_id_; connection_issue_retry_timer_.Stop();")
    && handler("RunIfGenerationLoopIsCurrent") === "void ConversationHandler::RunIfGenerationLoopIsCurrent( "
      + "uint64_t generation_loop_id, base::OnceClosure closure) { if (generation_loop_id == generation_loop_id_) { std::move(closure).Run(); } }"
    && handler("InitToolsForNewGenerationLoop").includes("auto barrier = base::BarrierClosure( tool_providers_.size(), "
      + "base::BindOnce(&ConversationHandler::RunIfGenerationLoopIsCurrent, weak_ptr_factory_.GetWeakPtr(), ++generation_loop_id_, std::move(on_updated))); "
      + "for (auto& tool_provider : tool_providers_) { tool_provider->UpdateToolsForNewGenerationLoop(barrier); }")
    && handler("PerformAssistantGenerationWithPossibleContent").includes("GeneratePageContent(base::BindOnce( "
      + "&ConversationHandler::RunIfGenerationLoopIsCurrent, weak_ptr_factory_.GetWeakPtr(), generation_loop_id_, "
      + "base::BindOnce(&ConversationHandler::PerformAssistantGeneration, weak_ptr_factory_.GetWeakPtr(), thread_uuid)));");
}

const chat = "components/ai_chat/core/browser/conversation_handler";
const checks = [
  ["panel-navigation", /(?:web\s*panel.*navigat|navigat.*web\s*panel)/i, ["browser/ui/sidebar/sidebar_web_panel_controller.cc"], checkPanel,
    "The web panel source returns on missing navigation contents before assigning the panel and marking it open. Navigation failures were not simulated."],
  ["incognito-preferences", /incognito.*adblockprefservice|adblockprefservice.*incognito/i,
    ["browser/brave_shields/ad_block_pref_service_factory.cc"], checkPrefs,
    "The ad block preference factory selects a separate incognito instance and passes the context profile’s preferences. Profile isolation was not tested."],
  ["wallet-tab", /wallet.*(?:links|navigat)|(?:links|navigat).*wallet/i,
    ["browser/ui/webui/brave_wallet/wallet_page/wallet_page_handler_android.cc"], checkWallet,
    "Android Wallet’s OpenTab checks the URL scheme and explicitly sets a default initiator origin before opening the tab. Browser navigation was not tested."],
  ["chat-loop", /(?:stop.*generation loop|generation loop.*stop)/i, [chat + ".cc", chat + ".h"], checkGeneration,
    "The chat stop path increments a loop ID after StopTask. Both the tool and page content callbacks check the ID. Cancellation timing was not exercised."],
];

export function nativeRules(pr) {
  return checks.filter(([, title, paths]) => title.test(pr.title) && paths.every((path) => pr.file_paths.includes(path)))
    .map(([check, , paths, verify, summary]) => ({
      check, paths,
      evaluate(data) {
        const sources = paths.map((path) => code(data[path]));
        if (verify(...sources)) return summary;
      },
    }));
}
