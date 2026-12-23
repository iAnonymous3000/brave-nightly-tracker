// Synthetic callback and journal adapters for the release's immediate
// rejection checks only. There is no wallet, transport or transaction storage.
#pragma once

#include <memory>
#include <stdexcept>
#include <tuple>
#include <type_traits>
#include <utility>

#ifndef CHECK_EQ
#define CHECK_EQ(x, y) CHECK((x) == (y))
#endif

namespace base::test {
// These guards complete synchronously. Own a copy of each result even when
// the callback receives a temporary string through a const reference.
template<class... Args>
class TestFuture {
  using Values = std::tuple<std::decay_t<Args>...>;
  std::optional<Values> result_;
 public:
  struct Callback {
    TestFuture* future;
    void Run(Args... args) {
      if (future->result_) throw std::logic_error("Duplicate guard callback");
      future->result_.emplace(std::forward<Args>(args)...);
    }
  };
  Callback GetCallback() { return {this}; }
  const auto& Get() const {
    if constexpr (sizeof...(Args) == 1) return std::get<0>(result_.value());
    else return result_.value();
  }
};
}  // namespace base::test

namespace brave_wallet {
// Preserve resource identity without loading a browser translation bundle.
enum {
  IDS_WALLET_INTERNAL_ERROR = 1,
  IDS_WALLET_SEND_TRANSACTION_FROM_EMPTY,
  IDS_BRAVE_WALLET_ZCASH_INVALID_ADDRESS_NETWORK_MISMATCH,
  IDS_BRAVE_WALLET_ZCASH_INVALID_UNIFIED_ADDRESS_MISSING_ORCHARD_PART,
  IDS_BRAVE_WALLET_ZCASH_INVALID_UNIFIED_ADDRESS,
};
namespace l10n_util {
std::string GetStringUTF8(int id) { return std::to_string(id); }
}
namespace mojom {
enum class CoinType { ZEC };
enum class KeyringId { kZCashMainnet, kZCashTestnet };
enum class ZCashTokenType { kNone, kTransparent, kOrchard, kIronwood };
enum class AccountKind { kDerived };
enum class ZCashTxType {
  kTransparentToTransparent, kShieldingIronwood, kTransparentToIronwood, kOrchardToIronwood,
  kMigratingIronwood, kIronwoodToIronwood, kOrchardToTransparent, kUnshieldingOrchard,
  kIronwoodToTransparent, kUnshieldingIronwood
};
constexpr char kZCashMainnet[] = "zcash_mainnet";

// Only the routing tags are used. No account or credential exists.
struct AccountIdPtr {
  CoinType coin = CoinType::ZEC;
  KeyringId keyring_id = KeyringId::kZCashMainnet;
  AccountKind kind = AccountKind::kDerived;
  explicit operator bool() const { return true; }
  AccountIdPtr Clone() const { return *this; }
  const AccountIdPtr* operator->() const { return this; }
};
struct NewZCashTransactionParams;
using NewZCashTransactionParamsPtr = std::unique_ptr<NewZCashTransactionParams>;
struct NewZCashTransactionParams {
  AccountIdPtr from;
  std::string to;
  unsigned int amount;
  bool sending_max_amount;
  std::optional<int> memo;
  ZCashTokenType zcash_token_type;
  std::nullptr_t swap_info;
  static NewZCashTransactionParamsPtr New(std::string_view network, AccountIdPtr from,
                                         std::string to, unsigned int amount, bool maximum,
                                         std::nullopt_t, ZCashTokenType sender, std::nullptr_t) {
    CHECK(network == kZCashMainnet);
    return std::make_unique<NewZCashTransactionParams>(NewZCashTransactionParams{from, std::move(to), amount, maximum, std::nullopt, sender, nullptr});
  }
};
struct TransactionInfoPtr {};
}  // namespace mojom

namespace recipient_checks { class ZCashTxManager; }
struct GuardJournal {
  size_t manager_calls = 0;
  std::vector<mojom::TransactionInfoPtr> forwarded;
  size_t total_requests() const { return forwarded.size(); }
};

class TxService {
  struct AccountResolver {
    bool ValidateAccountId(const mojom::AccountIdPtr& from) const {
      return from.coin == mojom::CoinType::ZEC && from.keyring_id == mojom::KeyringId::kZCashMainnet;
    }
  };
  AccountResolver resolver_;
  AccountResolver* account_resolver_delegate_ = &resolver_;
  GuardJournal& journal_;

  std::shared_ptr<recipient_checks::ZCashTxManager> manager_;
  recipient_checks::ZCashTxManager* GetZCashTxManager();

 public:
  using AddUnapprovedZCashTransactionCallback =
      base::test::TestFuture<bool, const std::string&, const std::string&>::Callback;
  explicit TxService(GuardJournal& journal) : journal_(journal) {}
  void AddUnapprovedZCashTransaction(mojom::NewZCashTransactionParamsPtr,
                                     AddUnapprovedZCashTransactionCallback);
  void GetAllTransactionInfo(mojom::CoinType, std::nullopt_t, std::nullptr_t,
      base::test::TestFuture<std::vector<mojom::TransactionInfoPtr>>::Callback callback) const {
    callback.Run(journal_.forwarded);
  }
};
}  // namespace brave_wallet

// The unsupported receiver also traverses the public type-selection
// method. Only the original pre-routing error can satisfy its assertions.
namespace brave_wallet::recipient_checks {
namespace base {
using ::base::expected;
using ::base::unexpected;
template<class... Args> [[noreturn]] int BindOnce(Args&&...) {
  throw std::logic_error("Unexpected downstream callback binding");
}
template<class T> T ok(T value) { return value; }
struct FeatureList {
  static bool IsEnabled(bool enabled) { return enabled; }
};
}  // namespace base
namespace features {
constexpr bool kBraveWalletZCashFeature = true;
struct Flag {
  bool enabled;
  bool Get() const { return enabled; }
};
// The transparent sender must encounter receiver validation before either
// routing branch. Neither feature state can supply a parsing result.
constexpr Flag kZCashShieldedTransactionsEnabled{true};
constexpr Flag kZCashIronwoodEnabled{true};
}
struct UnexpectedTokenType {
  template<class T> [[noreturn]] void operator<<(T) const {
    throw std::logic_error("Unsupported token type in recipient fixture");
  }
};
class ZCashWalletService {
 public:
  struct NoCreation {
    template<class... Args> [[noreturn]] void operator()(Args&&...) {
      throw std::logic_error("Unexpected creation request");
    }
  };
  NoCreation CreateTransparentToIronwoodTransaction, CreateOrchardToIronwoodTransaction,
      CreateIronwoodToIronwoodTransaction, CreateOrchardToTransparentTransaction,
      CreateIronwoodToTransparentTransaction, CreateFullyTransparentTransaction;
  base::expected<mojom::ZCashTxType, mojom::ZCashAddressError>
  GetTransactionType(const mojom::AccountIdPtr&, mojom::ZCashTokenType, const std::string&);
 private:
  template<class... Args>
  [[noreturn]] mojom::ZCashTxType GetOrchardRecipientTransactionType(Args&&...) {
    throw std::logic_error("Recipient reached downstream routing");
  }
  template<class... Args>
  [[noreturn]] mojom::ZCashTxType GetShieldedToTransparentTransactionType(Args&&...) {
    throw std::logic_error("Recipient reached downstream routing");
  }
};

// Only the two malformed bare strings get as far as the manager's real
// classification step. Metadata has no backing store or transaction data.
struct ZCashTransaction {};
struct ZCashTxMeta {
  static ZCashTxMeta MakeUnapproved(mojom::AccountIdPtr, std::unique_ptr<ZCashTransaction>,
                                    std::string_view, std::nullptr_t) { return {}; }
};
std::string_view GetNetworkForZCashAccount(const mojom::AccountIdPtr& from) {
  CHECK(from->keyring_id == mojom::KeyringId::kZCashMainnet);
  return mojom::kZCashMainnet;
}
constexpr uint64_t kZCashFullAmount = 0;
struct OrchardMemo {};
[[noreturn]] std::optional<OrchardMemo> ToOrchardMemo(std::optional<int>) {
  throw std::logic_error("Unexpected memo processing");
}
class ZCashTxManager {
  ZCashWalletService validator_;
  ZCashWalletService* zcash_wallet_service_ = &validator_;
  struct NoContinuation {
    GuardJournal& journal;
    [[noreturn]] int GetWeakPtr() {
      journal.forwarded.emplace_back();
      throw std::logic_error("Unexpected continuation");
    }
  } weak_factory_;
  void ContinueAddUnapprovedTransaction() { throw std::logic_error("Unexpected continuation"); }
 public:
  explicit ZCashTxManager(GuardJournal& journal) : weak_factory_{journal} {}
  using AddUnapprovedZCashTransactionCallback = TxService::AddUnapprovedZCashTransactionCallback;
  void AddUnapprovedZCashTransaction(mojom::NewZCashTransactionParamsPtr, AddUnapprovedZCashTransactionCallback);
};
}  // namespace brave_wallet::recipient_checks
namespace brave_wallet {
recipient_checks::ZCashTxManager* TxService::GetZCashTxManager() {
  ++journal_.manager_calls;
  if (!manager_) manager_ = std::make_shared<recipient_checks::ZCashTxManager>(journal_);
  return manager_.get();
}
}  // namespace brave_wallet
