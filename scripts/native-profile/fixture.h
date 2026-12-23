// Runtime substitutes for the pinned unit fixtures. These hold only memory
// local to the current case. No filesystem, network, accounts or OS services.
#pragma once
#include <gtest/gtest.h>

#include <algorithm>
#include <deque>
#include <expected>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

#define FROM_HERE 0
#define BUILDFLAG(name) name
#define IS_ANDROID 1
#define BASE_FEATURE(name, initial) inline base::Feature name{initial}
#define REQUIRE(x) GTEST_CHECK_(static_cast<bool>(x))

template <class T> using scoped_refptr = std::shared_ptr<T>;
template <class T> using raw_ptr = T*;
using GURL = std::string;  // The fixture uses canonical ASCII literals.

namespace base {
using std::expected;
using std::unexpected;
using Location = int;
struct Time {
  int hours = 0;
  auto operator<=>(const Time&) const = default;
  static Time Now() { return {2400}; }
  Time operator+(int delta) const { return {hours + delta}; }
  Time operator-(int delta) const { return {hours - delta}; }
};
inline int Hours(int n) { return n; }
inline int Days(int n) { return 24 * n; }
inline std::u16string ASCIIToUTF16(const std::string& s) { return {s.begin(), s.end()}; }
template <class T> auto WrapUnique(T* p) { return std::unique_ptr<T>(p); }
template <class T> auto WrapRefCounted(T* p) {
  return std::static_pointer_cast<T>(p->shared_from_this());
}
template <class T> struct WeakPtr {
  T* p;
  std::weak_ptr<int> lifetime;
  template <class Base> operator WeakPtr<Base>() const { return {p, lifetime}; }
  explicit operator bool() const { return !lifetime.expired(); }
  T* operator->() const { REQUIRE(*this); return p; }
};
template <class T> struct WeakPtrFactory {
  T* p;
  std::shared_ptr<int> lifetime = std::make_shared<int>();
  WeakPtr<T> GetWeakPtr() { return {p, lifetime}; }
};
struct OnceClosure : std::function<void()> {
  using std::function<void()>::function;
  OnceClosure() = default;
  OnceClosure(std::function<void()> f) : std::function<void()>(std::move(f)) {}
  void Run() {
    auto fn = std::exchange(*this, OnceClosure{});
    fn();
  }
};
using RepeatingClosure = std::function<void()>;
inline auto DoNothing() { return [] {}; }
template <class F, class T> auto BindOnce(F method, WeakPtr<T> weak) {
  return [method, weak] { if (weak) std::invoke(method, weak.p); };
}
template <class F, class... Args> auto BindOnce(F method, Args... args) {
  return std::bind_front(method, std::move(args)...);
}
template <class F, class... Args> auto BindRepeating(F method, Args... args) {
  return std::bind_front(method, std::move(args)...);
}
inline auto BarrierClosure(int count, OnceClosure done) {
  return [left = std::make_shared<int>(count), done]() mutable {
    REQUIRE(*left > 0);
    if (--*left == 0) done.Run();
  };
}

struct SequencedTaskRunner {
  std::deque<OnceClosure> tasks;
  static SequencedTaskRunner* GetCurrentDefault() {
    static SequencedTaskRunner runner;
    return &runner;
  }
  void PostTask(Location, OnceClosure task) { tasks.push_back(std::move(task)); }
  bool Step() {
    if (tasks.empty()) return false;
    auto fn = std::move(tasks.front());
    tasks.pop_front();
    fn.Run();
    return true;
  }
};
struct SupportsUserData {
  struct Data { virtual ~Data() = default; };
  std::map<const void*, std::unique_ptr<Data>> items;
  Data* GetUserData(const void* key) {
    auto it = items.find(key);
    return it == items.end() ? nullptr : it->second.get();
  }
  void SetUserData(const void* key, std::unique_ptr<Data> item) {
    REQUIRE(items.emplace(key, std::move(item)).second);
  }
  std::unique_ptr<Data> TakeUserData(const void* key) {
    auto node = items.extract(key);
    REQUIRE(!node.empty());
    return std::move(node.mapped());
  }
};
constexpr bool FEATURE_ENABLED_BY_DEFAULT = true, FEATURE_DISABLED_BY_DEFAULT = false;
struct Feature { bool enabled; };
struct FeatureList { static bool IsEnabled(Feature f) { return f.enabled; } };
namespace test {
struct ScopedFeatureList {
  Feature* flag = nullptr;
  bool previous = false;
  void InitWithFeatureState(Feature& f, bool state) {
    REQUIRE(!flag);
    flag = &f;
    previous = std::exchange(f.enabled, state);
  }
  void InitAndEnableFeature(Feature& f) { InitWithFeatureState(f, true); }
  void InitAndDisableFeature(Feature& f) { InitWithFeatureState(f, false); }
  ~ScopedFeatureList() { if (flag) flag->enabled = previous; }
};
struct TaskEnvironment {
  ~TaskEnvironment() {
    auto& tasks = SequencedTaskRunner::GetCurrentDefault()->tasks;
    EXPECT_TRUE(tasks.empty());
    tasks.clear();
  }
};
template <class T> struct TestFuture {
  bool ready = false;
  auto GetCallback() { return [this] { REQUIRE(!ready); ready = true; }; }
  bool IsReady() const { return ready; }
  bool Wait() {
    for (int i = 0; !ready && i < 1000; ++i)
      if (!SequencedTaskRunner::GetCurrentDefault()->Step()) break;
    return ready;
  }
};
}  // namespace test
}  // namespace base

// Synthetic sync state, controlled exclusively by the upstream test fixture.
namespace signin { enum class ConsentLevel { kSync }; }
namespace syncer {
enum class WipeModelUponSyncDisabledBehavior { kAlways, kNever };
enum class UserSelectableType { kPasswords };
struct SyncService {
  enum class TransportState { DISABLED, PAUSED, START_DEFERRED, INITIALIZING,
                              PENDING_DESIRED_CONFIGURATION, CONFIGURING, ACTIVE };
  bool consent = false;
  TransportState transport = TransportState::DISABLED;
  bool IsLocalSyncEnabled() const { return false; }
  bool IsSyncFeatureEnabled() const { return consent; }
  TransportState GetTransportState() const { return transport; }
  bool IsEngineInitialized() const { return transport == TransportState::ACTIVE; }
  const SyncService* GetUserSettings() const { return this; }
  bool IsPassphraseRequired() const { return false; }
  bool IsTrustedVaultKeyRequired() const { return false; }
  const SyncService& GetSelectedTypes() const { return *this; }
  bool Has(UserSelectableType type) const { return consent && type == UserSelectableType::kPasswords; }
};
struct TestSyncService : SyncService {
  void SetSignedIn(signin::ConsentLevel level) { consent = level == signin::ConsentLevel::kSync; }
  void SetMaxTransportState(TransportState state) { transport = state; }
};
}  // namespace syncer

namespace content {
using BrowserTaskEnvironment = base::test::TaskEnvironment;
struct BrowserContext {};
}
namespace password_manager {
struct IsAccountStore {
  bool account;
  constexpr explicit IsAccountStore(bool b) : account(b) {}
  bool value() const { return account; }
};
using PasswordString = std::u16string;
struct PasswordForm {
  enum class Store { kProfileStore, kAccountStore };
  Store in_store = Store::kProfileStore;
  int primary_key = 0;
  GURL url;
  std::string signon_realm;
  std::u16string username_element, username_value, password_element, password_value;
  bool blocked_by_user = false;
  base::Time date_created, date_password_modified, date_last_used;
  std::vector<std::pair<std::u16string, base::Time>> notes;
};
using StoredCredential = PasswordForm;
inline auto CloneStoredCredential(const StoredCredential& value) { return value; }
inline auto FromPasswordForm(const PasswordForm& value) { return value; }
enum class PasswordStoreBackendErrorType { kUncategorized };
struct PasswordStoreBackendError { PasswordStoreBackendErrorType type; };
}  // namespace password_manager
