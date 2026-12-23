// Public sender tags and immediate callback results only. Every downstream
// dependency is deliberately inaccessible, including construction of a task.
#pragma once

namespace brave_wallet::service_checks {
namespace base {
using ::base::expected;
using ::base::unexpected;
using ::base::HexStringToBytes;
using Parameters = std::map<std::string, std::string>;
using Settings = std::map<int, Parameters>;
inline thread_local Settings switches;

struct FeatureList {
  static bool IsEnabled(int feature) { return switches.contains(feature); }
};

namespace test {
class ScopedFeatureList {
  Settings previous_ = switches;
 public:
  ~ScopedFeatureList() { switches = std::move(previous_); }
  void InitWithFeaturesAndParameters(Settings active, std::initializer_list<int> disabled) {
    CHECK(disabled.size() == 0);
    switches = std::move(active);
  }
};

template<class Result> class TestFuture {
  std::optional<Result> result_;
 public:
  struct Callback {
    TestFuture* target;
    void Run(Result result) {
      CHECK(!target->IsReady());
      target->result_.emplace(std::move(result));
    }
  };
  Callback GetCallback() { return {this}; }
  bool IsReady() const { return result_.has_value(); }
  Result Take() {
    CHECK(IsReady());
    return std::move(*std::exchange(result_, std::nullopt));
  }
};
}  // namespace test

template<class T> struct PassKey {};
template<class... Args> [[noreturn]] int BindOnce(Args&&...) { std::abort(); }
}  // namespace base

namespace features {
enum { kBraveWalletBitcoinFeature, kBraveWalletZCashFeature };
struct Parameter {
  const char* name;
  bool Get() const {
    const auto& settings = base::switches.at(kBraveWalletZCashFeature);
    auto it = settings.find(name);
    return it != settings.end() && it->second == "true";
  }
};
constexpr Parameter kZCashShieldedTransactionsEnabled{"zcash_shielded_transactions_enabled"};
constexpr Parameter kZCashIronwoodEnabled{"zcash_ironwood_enabled"};
}  // namespace features

constexpr int IDS_WALLET_METHOD_NOT_SUPPORTED_ERROR = 1000;
struct ZCashTransaction { ZCashTransaction() = delete; };

class UnavailableTask {
 public:
  template<class... Args> explicit UnavailableTask(Args&&...) { std::abort(); }
  [[noreturn]] void Start(int) { std::abort(); }
};
using ZCashCreateOrchardToTransparentTransactionTask = UnavailableTask;
using ZCashCreateIronwoodToTransparentTransactionTask = UnavailableTask;

class ZCashWalletService {
  std::set<std::unique_ptr<UnavailableTask>> create_orchard_to_transparent_transaction_tasks_;
  std::set<std::unique_ptr<UnavailableTask>> create_ironwood_to_transparent_transaction_tasks_;
  struct { [[noreturn]] int GetWeakPtr() { std::abort(); } } weak_ptr_factory_;
  [[noreturn]] int CreateActionContext(const mojom::AccountIdPtr&) { std::abort(); }
  [[noreturn]] void OnCreateOrchardToTransparentTransactionTaskDone() { std::abort(); }
  [[noreturn]] void OnCreateIronwoodToTransparentTransactionTaskDone() { std::abort(); }
 public:
  using CreateTransactionCallback = base::test::TestFuture<base::expected<ZCashTransaction, std::string>>::Callback;
  void CreateOrchardToTransparentTransaction(mojom::AccountIdPtr, const std::string&, uint64_t, CreateTransactionCallback);
  void CreateIronwoodToTransparentTransaction(mojom::AccountIdPtr, const std::string&, uint64_t, CreateTransactionCallback);
};
}  // namespace brave_wallet::service_checks
