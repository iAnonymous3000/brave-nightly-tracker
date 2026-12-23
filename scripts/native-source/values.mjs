// These rules inspect release declarations and call sites only. A match
// cannot supply a native test pass, permission decision or runtime verdict.
const common = "components/brave_wallet/common/";
const ui = "components/brave_wallet_ui/";
const panel = "browser/ui/webui/brave_wallet/wallet_panel/wallet_panel_handler.cc";
const schema = common + "brave_wallet.mojom";
const permissions = ui + "common/slices/endpoints/site_permissions.endpoints.ts";
const container = ui + "panel/container.tsx";
const checks = [
  ["wallet-permission-id", /accountid.*permission/i, [schema, permissions],
    (api, endpoint) => api.includes("RequestPermission(AccountId account_id) => (bool success);")
      && endpoint.includes("requestSitePermission: mutation<true, BraveWallet.AccountId>({")
      && endpoint.includes("await panelHandler.requestPermission(accountId)"),
    "The permission API takes AccountId and the site permission mutation passes an account ID. Grant and denial flows remain untested."],
  ["wallet-panel-occlusion", /panel occlusion/i, [panel, container],
    (handler, view) => handler.includes("observers_.Get(id)->OnOccludedChanged(panel && panel->is_occluded());")
      && handler.includes("void WalletPanelHandler::OnOccludedChanged(bool occluded) { for (auto& observer : observers_) { observer->OnOccludedChanged(occluded); } }")
      && view.includes("<OcclusionGate> <ContainerContent /> </OcclusionGate>"),
    "The handler reports initial panel coverage and forwards changes. The panel wraps its content in OcclusionGate. No window overlap was simulated."],
  ["wallet-pending-request", /pending permission request/i, [schema, panel, permissions],
    (api, handler, endpoint) => api.includes("GetPendingPermissionRequest() => (PendingPermissionRequest? request);")
      && handler.includes("void WalletPanelHandler::GetPendingPermissionRequest( GetPendingPermissionRequestCallback callback) { if (!web_contents()) { std::move(callback).Run(nullptr); return; } std::move(callback).Run(MakePendingPermissionRequest(web_contents())); }")
      && endpoint.includes("const { request } = await api.panelHandler.getPendingPermissionRequest()"),
    "The nullable pending request API has a panel query and a handler that returns null without tab contents. No live permission request was exercised."],
  ["wallet-polkadot-restriction", /restricted address.*polkadot/i, [panel],
    (handler) => handler.includes("if (brave_wallet::PolkadotHumanCallIsRestricted(decoded->as_human)) { std::move(callback).Run(nullptr); return; }"),
    "The panel handler contains an early null return for a decoded call flagged as restricted. Restriction matching and enforcement were not tested."],
  ["wallet-polkadot-tip", /tip.*polkadot|polkadot.*tip/i, [schema, common + "polkadot_bridge.mojom", panel],
    (api, bridge, handler) => /struct PolkadotSignRequestDetails \{ [^{}]*uint128 tip;/.test(api)
      && /struct PolkadotDecodedPayload \{ [^{}]*uint128 tip;/.test(bridge)
      && handler.includes("auto tip = std::move(decoded->tip);")
      && handler.includes("std::move(as_human), std::move(tip), std::move(callback)")
      && handler.includes("details->tip = std::move(tip);"),
    "Both Polkadot interface structures declare a tip field and the panel handler assigns it to request details. No displayed amount was verified."],
  ["wallet-polkadot-asset-id", /non-null asset ids?/i, ["components/brave_wallet/browser/polkadot/polkadot_api_impl.cc"],
    (api) => api.includes('constexpr std::string_view kAssetId = "assetId";')
      && api.includes("if (const auto* asset_id = payload->Find(kAssetId); asset_id && !asset_id->is_none()) { std::move(callback).Run(nullptr, InternalError()); return; }"),
    "The Polkadot API source contains an error return when assetId is present and non-null. No application request was executed."],
  ["wallet-polkadot-panel", /polkadot.*dapp signing|dapp signing.*polkadot/i, [container],
    (view) => view.includes("data: signPolkadotTransactionRequests, isLoading: isLoadingSignPolkadotTransactionRequests, } = useGetPendingSignPolkadotTransactionRequestsQuery()")
      && view.includes("if (signPolkadotTransactionRequests?.length) { return ( <PanelWrapper> <PendingSignPolkadotTransactionRequestsPanel /> </PanelWrapper> ) }"),
    "The panel queries pending Polkadot requests and contains a rendering branch for a nonempty list. The panel was not opened."],
  ["wallet-zcash-recipient-ui", /zcash.*validations?/i, [ui + "page/screens/send/send_screen/send_screen.tsx"],
    (screen) => screen.includes("const hasInvalidZCashRecipientType = tokenFromParams?.coin === BraveWallet.CoinType.ZEC && getZCashTransactionTypeResult.error === BraveWallet.ZCashAddressError.kInvalidRecipientType")
      && screen.includes("const sendErrorMessage = hasInvalidZCashRecipientType ? getLocale(S.BRAVE_WALLET_ZCASH_INVALID_RECIPIENT_TYPE)")
      && /const isReviewButtonDisabled = [^;{}]*\|\| hasInvalidZCashRecipientType \|\|/.test(screen)
      && screen.includes("isDisabled={isReviewButtonDisabled}"),
    "The send screen references a recipient-type error message and includes that error in its review button condition. Address validation and sending were not exercised."],
];

export function valuesRules(pr) {
  return checks.filter(([, title, paths]) => title.test(pr.title) && paths.every((path) => pr.file_paths.includes(path)))
    .map(([check, , paths, verify, summary]) => ({
      check, paths,
      evaluate(data) {
        const sources = paths.map((path) => data[path].replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ").replace(/\s+/g, " "));
        if (verify(...sources)) return summary;
      },
    }));
}
