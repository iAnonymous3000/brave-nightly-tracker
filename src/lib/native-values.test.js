import { valuesRules } from "../../scripts/native-source/values.mjs";

const common = "components/brave_wallet/common/";
const api = common + "brave_wallet.mojom";
const bridge = common + "polkadot_bridge.mojom";
const handler = "browser/ui/webui/brave_wallet/wallet_panel/wallet_panel_handler.cc";
const panel = "components/brave_wallet_ui/panel/container.tsx";
const endpoint = "components/brave_wallet_ui/common/slices/endpoints/site_permissions.endpoints.ts";
const asset = "components/brave_wallet/browser/polkadot/polkadot_api_impl.cc";
const screen = "components/brave_wallet_ui/page/screens/send/send_screen/send_screen.tsx";

test.each([
  ["AccountId in wallet permission APIs", [api, endpoint], "wallet-permission-id"],
  ["Wallet panel occlusion", [handler, panel], "wallet-panel-occlusion"],
  ["Get pending permission request", [api, handler, endpoint], "wallet-pending-request"],
  ["Restricted address in Polkadot", [handler], "wallet-polkadot-restriction"],
  ["Carry tip over Polkadot bridge", [api, bridge, handler], "wallet-polkadot-tip"],
  ["Reject non-null asset IDs", [asset], "wallet-polkadot-asset-id"],
  ["Polkadot dapp signing UI", [panel], "wallet-polkadot-panel"],
  ["Additional ZCash validations", [screen], "wallet-zcash-recipient-ui"],
])("%s needs all its changed files and matching declarations", (title, file_paths, check) => {
  const [rule] = valuesRules({ title, file_paths });
  expect(rule.check).toBe(check);
  expect(rule.paths).toEqual(file_paths);
  expect(rule.evaluate(Object.fromEntries(file_paths.map((path) => [path, ""])))).toBeUndefined();
  expect(valuesRules({ title, file_paths: file_paths.slice(1) })).toEqual([]);
  expect(valuesRules({ title: "Rename mocks", file_paths })).toEqual([]);
});

test("the Polkadot tip declaration must belong to both expected structures and reach the details field", () => {
  const [rule] = valuesRules({ title: "Polkadot tip", file_paths: [api, bridge, handler] });
  const data = {
    [api]: "struct PolkadotSignRequestDetails { uint128 tip; };",
    [bridge]: "struct PolkadotDecodedPayload {\n uint128 tip; };",
    [handler]: "auto tip = std::move(decoded->tip); relay(std::move(as_human), std::move(tip), std::move(callback)); details->tip = std::move(tip);",
  };
  expect(rule.evaluate(data)).toContain("No displayed amount was verified");
  expect(rule.evaluate({ ...data, [api]: "struct PolkadotSignRequestDetails { }; struct Other { uint128 tip; };" })).toBeUndefined();
  expect(rule.evaluate({ ...data, [bridge]: "/* " + data[bridge] + " */" })).toBeUndefined();
  expect(rule.evaluate({ ...data, [handler]: data[handler].replace("details->", "// details->") })).toBeUndefined();
});

test("the asset ID check distinguishes absent or null data from present values", () => {
  const [rule] = valuesRules({ title: "Reject non-null asset IDs", file_paths: [asset] });
  const source = 'constexpr std::string_view kAssetId = "assetId";\n'
    + "if (const auto* asset_id = payload->Find(kAssetId); asset_id && !asset_id->is_none()) {\n"
    + "std::move(callback).Run(nullptr, InternalError()); return; }";
  expect(rule.evaluate({ [asset]: source })).toContain("No application request was executed");
  for (const broken of [source.replace("!", ""), source.replace("return;", ""), source.replace("assetId", "other")]) {
    expect(rule.evaluate({ [asset]: broken })).toBeUndefined();
  }
});
