// Inert value objects and synchronous edges for the pinned Wallet functions.
// Inputs are opaque labels. There are no credentials, keys, RPCs or storage.
#pragma once
#include <gtest/gtest.h>
#include <algorithm>
#include <cctype>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace base {
bool EqualsCaseInsensitiveASCII(std::string_view a, std::string_view b) {
  auto lower = [](unsigned char c) { return std::tolower(c); };
  return std::ranges::equal(a, b, {}, lower, lower);
}
template <typename Value, typename Error>
using expected = std::optional<Value>;
}
namespace url {
struct Origin {
  std::string label;
  static Origin Create(Origin origin) { return origin; }
};
}
namespace content {
struct WebContents {
  void* GetBrowserContext() { return this; }
};
}
namespace permissions {
struct Request {
  int kind;
  url::Origin input;
  int request_type() const { return kind; }
  url::Origin requesting_origin() const { return input; }
};
struct PermissionRequestManager {
  static PermissionRequestManager* FromWebContents(content::WebContents*);
  std::vector<Request*> items;
  auto& Requests() { return items; }
};
std::optional<int> RequestTypeToContentSettingsType(int kind) {
  return kind ? std::optional<int>(kind) : std::nullopt;
}
}
namespace brave_wallet {
using uint128_t = uint64_t;
namespace mojom {
struct AccountId {
  std::string unique_key;
  int coin;
  const AccountId* operator->() const { return this; }
  bool operator==(const AccountId&) const = default;
  AccountId Clone() const { return *this; }
  explicit operator bool() const { return !unique_key.empty(); }
  AccountId(std::string key, int type) : unique_key(key), coin(type) {}
  AccountId(std::nullptr_t) : coin(0) {}
};
using AccountIdPtr = AccountId;
struct Account {
  AccountId account_id;
  const Account* operator->() const { return this; }
  Account Clone() const { return *this; }
  bool operator==(const Account&) const = default;
  explicit operator bool() const { return bool(account_id); }
  Account(std::nullptr_t) : account_id(nullptr) {}
  Account(std::string key, int coin) : account_id(key, coin) {}
};
using AccountInfoPtr = Account;
struct PendingPermissionRequest {
  url::Origin origin;
  std::vector<AccountIdPtr> accounts;
  static auto New(url::Origin origin, std::vector<AccountIdPtr> accounts) {
    return std::make_unique<PendingPermissionRequest>(PendingPermissionRequest{origin, accounts});
  }
};
using PendingPermissionRequestPtr = std::unique_ptr<PendingPermissionRequest>;
struct PanelHandlerObserver {
  std::vector<bool> changes;
  void OnOccludedChanged(bool value) { changes.push_back(value); }
};
struct uint128 { uint64_t high, low; };
using uint128Ptr = std::unique_ptr<uint128>;
struct PolkadotFeeEstimate {
  static uint64_t New(uint64_t estimate) { return estimate; }
};
struct PolkadotSignRequestDetails {
  std::string as_human;
  uint128Ptr tip;
  std::optional<uint64_t> fee;
  static auto New() { return std::make_unique<PolkadotSignRequestDetails>(); }
};
}
struct KeyringService {
  KeyringService(int = 0, int = 0, int = 0) {}
  std::vector<mojom::Account> accounts;
  auto& GetAllAccountInfos() { return accounts; }
  mojom::AccountInfoPtr FindAccountByUniqueKey(std::string_view);
};
struct KeyringServiceUnitTest : testing::Test {
  int json_rpc_service() { return 0; }
  int GetPrefs() { return 0; }
  int GetLocalState() { return 0; }
  struct AccountUtils {
    KeyringService* service;
    explicit AccountUtils(KeyringService* s) : service(s) {}
    void CreateWallet(int, int) { service->accounts = {{"first", 1}, {"second", 2}, {"third", 1}}; }
  };
  static constexpr int kMnemonicDivideCruise = 0, kPasswordBrave = 0;
};
struct BraveWalletServiceFactory {
  static BraveWalletServiceFactory* GetServiceForContext(void*);
  KeyringService service;
  KeyringService* keyring_service() { return &service; }
};
std::string GetAccountPermissionIdentifier(const mojom::AccountId& id) { return id.unique_key; }
int CoinTypeToContentSettingsType(int coin) { return coin; }
url::Origin MakeOriginInfo(url::Origin value) { return value; }
// Synthetic mapping only. Brave origin parsing is outside this fixture.
bool ParseRequestingOriginFromSubRequest(int, url::Origin input, url::Origin* origin, std::string* id) {
  *origin = {"site.invalid"};
  *id = input.label;
  return !id->empty();
}
uint64_t Uint128ToMojom(uint64_t n) { return n; }
}
struct Tab : content::WebContents {
  permissions::PermissionRequestManager requests;
  brave_wallet::BraveWalletServiceFactory wallet;
};
permissions::PermissionRequestManager* permissions::PermissionRequestManager::FromWebContents(content::WebContents* tab) {
  return &static_cast<Tab*>(tab)->requests;
}
brave_wallet::BraveWalletServiceFactory* brave_wallet::BraveWalletServiceFactory::GetServiceForContext(void* context) {
  return &static_cast<Tab*>(static_cast<content::WebContents*>(context))->wallet;
}
namespace mojo {
template <typename T> using PendingRemote = T*;
}
struct WalletPanelUI {
  bool covered;
  bool is_occluded() const { return covered; }
  template <typename T> T* GetAs() { return this; }
};
template <typename T> struct Callback {
  std::function<void(T)> action;
  void Run(T value) { action(std::move(value)); }
};
struct WalletPanelHandler {
  struct Observers : std::vector<brave_wallet::mojom::PanelHandlerObserver*> {
    auto Add(value_type observer) { push_back(observer); return size()-1; }
    auto Get(size_t index) { return at(index); }
  } observers_;
  WalletPanelUI* webui_controller_ = nullptr;
  Tab* tab = nullptr;
  Tab* web_contents() const { return tab; }
  void AddObserver(brave_wallet::mojom::PanelHandlerObserver*);
  void OnOccludedChanged(bool);
  using GetPendingPermissionRequestCallback = Callback<brave_wallet::mojom::PendingPermissionRequestPtr>;
  void GetPendingPermissionRequest(GetPendingPermissionRequestCallback);
  using GetPolkadotSignRequestDetailsCallback = Callback<std::unique_ptr<brave_wallet::mojom::PolkadotSignRequestDetails>>;
  void OnPolkadotFeeEstimated(std::string, brave_wallet::mojom::uint128Ptr, GetPolkadotSignRequestDetailsCallback,
                             base::expected<brave_wallet::uint128_t, std::string>);
};

// Only the release field gate runs. The synthetic input intentionally has
// no account, chain, transaction or external service.
struct Field {
  enum Value { Null, Zero, Text, Other } value;
  bool is_none() const { return value == Null; }
};
struct Payload {
  std::optional<Field> asset;
  const Field* Find(std::string_view key) const {
    return key == "assetId" && asset ? &*asset : nullptr;
  }
};
struct Rejection {
  bool& rejected;
  void Run(std::nullptr_t, int) { rejected = true; }
};
int InternalError() { return 1; }
