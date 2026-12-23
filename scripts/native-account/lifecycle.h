// Narrow synchronous substitutes for the Chromium infrastructure used by the
// account observer fixture. No disk state, transport, keys or account actions.
#pragma once
#include <map>
#include <variant>
#include <vector>

#define CHECK_EQ(a, b) CHECK((a) == (b))
#define CHECK_IS_TEST() CHECK(testing::UnitTest::GetInstance()->current_test_info())

struct KeyedService { virtual ~KeyedService() = default; };

template<class T> struct raw_ref {
  T& value;
  explicit raw_ref(T& ref) : value(ref) {}
  T& operator*() const { return value; }
  T* operator->() const { return &value; }
};

namespace base {
struct OneShotTimer {};
template<class Signature> struct RepeatingCallback;
template<class... Args> struct RepeatingCallback<void(Args...)> {
  std::function<void(Args...)> fn;
  explicit operator bool() const { return bool(fn); }
  void Run(Args... args) const { fn(std::move(args)...); }
};
using RepeatingClosure = RepeatingCallback<void()>;
template<class T, class... Args>
auto BindRepeating(void (T::*fn)(Args...), T* self) {
  return RepeatingCallback<void(Args...)>{[=](Args... args) { (self->*fn)(std::move(args)...); }};
}
template<class T, class Arg>
auto BindOnce(void (T::*fn)(Arg), std::weak_ptr<T> target) {
  return OnceCallback<void(Arg)>{[=](Arg arg) {
    if (auto self = target.lock()) ((*self).*fn)(std::move(arg));
  }};
}

class DictValue {
  std::map<std::string, std::string> strings;
  std::map<std::string, int> numbers;
  std::map<std::string, DictValue> dictionaries;
 public:
  DictValue& Set(std::string key, std::string value) { strings[key] = value; return *this; }
  DictValue& Set(std::string key, int value) { numbers[key] = value; return *this; }
  DictValue& Set(std::string key, const DictValue& value) { dictionaries[key] = value; return *this; }
  const std::string* FindString(const std::string& key) const {
    return strings.contains(key) ? &strings.at(key) : nullptr;
  }
  std::optional<int> FindInt(const std::string& key) const {
    return numbers.contains(key) ? std::optional(numbers.at(key)) : std::nullopt;
  }
  const DictValue* FindDict(const std::string& key) const {
    return dictionaries.contains(key) ? &dictionaries.at(key) : nullptr;
  }
};
}  // namespace base

struct PrefService {
  std::map<std::string, base::DictValue> values;
  std::map<std::string, base::RepeatingClosure> callbacks;
  void RegisterDictionaryPref(const std::string& key, base::DictValue value) {
    CHECK(values.emplace(key, std::move(value)).second);
  }
  const base::DictValue& GetDict(const std::string& key) const { return values.at(key); }
  void SetDict(const std::string& key, base::DictValue value) {
    values.at(key) = std::move(value);
    if (callbacks.contains(key)) callbacks.at(key).Run();
  }
};
using PrefRegistrySimple = PrefService;
struct PrefChangeRegistrar {
  PrefService* service = nullptr;
  void Init(PrefService* prefs) { service = prefs; }
  void Add(const std::string& key, base::RepeatingClosure cb) {
    CHECK(service->callbacks.emplace(key, std::move(cb)).second);
  }
  ~PrefChangeRegistrar() { if (service) service->callbacks.clear(); }
};
struct ScopedDictPrefUpdate {
  PrefService* prefs;
  std::string key;
  base::DictValue data;
  ScopedDictPrefUpdate(PrefService* p, std::string name)
      : prefs(p), key(name), data(p->GetDict(name)) {}
  base::DictValue* operator->() { return &data; }
  ~ScopedDictPrefUpdate() { prefs->SetDict(key, std::move(data)); }
};

namespace network { struct SharedURLLoaderFactory {}; }
namespace os_crypt_async {
// Empty readiness signal only. The fixture explicitly releases it after binding
// a receiver to the service, while the production InitializingState is active.
struct Encryptor {};
struct OSCryptAsync {
  base::OnceCallback<void(std::shared_ptr<Encryptor>)> ready;
  void GetInstance(decltype(ready) cb) { CHECK(!ready.fn); ready = std::move(cb); }
  void Complete() { ready.Run(std::make_shared<Encryptor>()); }
};
}  // namespace os_crypt_async

namespace mojo {
template<class T> using PendingRemote = T*;
template<class T> struct Receiver {
  T* target;
  PendingRemote<T> BindNewPipeAndPassRemote() { return target; }
  void FlushForTesting() {}  // Synchronous delivery.
};
template<class T> struct RemoteSet {
  std::vector<T*> members;
  size_t Add(T* target) { members.push_back(target); return members.size() - 1; }
  T* Get(size_t i) { return members.at(i); }
  auto begin() { return members.begin(); }
  auto end() { return members.end(); }
};

template<class T> struct Pipe {
  T* bound = nullptr;
  unsigned bindings = 0;
};
template<class T> using PendingReceiver = std::shared_ptr<Pipe<T>>;
template<class T> struct Remote {
  PendingReceiver<T> pipe = std::make_shared<Pipe<T>>();
  auto BindNewPipeAndPassReceiver() { return pipe; }
  T* operator->() const { CHECK(pipe->bound); return pipe->bound; }
  bool is_bound() const { return pipe->bound != nullptr; }
};
template<class T> struct ReceiverSet {
  std::vector<PendingReceiver<T>> pipes;
  void Add(T* target, PendingReceiver<T> pipe) {
    CHECK(!pipe->bound);
    pipe->bound = target;
    ++pipe->bindings;
    pipes.push_back(std::move(pipe));
  }
  auto TakeReceivers() {
    for (auto& pipe : pipes) pipe->bound = nullptr;
    return std::exchange(pipes, {});
  }
  ~ReceiverSet() { TakeReceivers(); }
};
}  // namespace mojo

namespace brave_account::mojom {
// Value-based subset of the generated Mojo structs. Equality covers the state
// tag, address, optional verification, intent and verified address.
template<class T> struct Ptr {
  using Struct = T;
  std::optional<T> data;
  Ptr() = default;
  Ptr(std::nullptr_t) {}
  Ptr(T obj) : data(std::move(obj)) {}
  explicit operator bool() const { return data.has_value(); }
  const T& operator*() const { return data.value(); }
  const T* operator->() const { return &data.value(); }
  Ptr Clone() const { return *this; }
  bool operator==(const Ptr&) const = default;
  bool Equals(const Ptr& other) const { return *this == other; }
};
enum class LoggedOutVerificationIntent { kRegistration = 0, kResetPassword = 1 };
enum class LoggedInVerificationIntent { kChangePassword = 0 };
inline bool IsKnownEnumValue(LoggedOutVerificationIntent value) {
  return value == LoggedOutVerificationIntent::kRegistration ||
         value == LoggedOutVerificationIntent::kResetPassword;
}
inline bool IsKnownEnumValue(LoggedInVerificationIntent value) {
  return value == LoggedInVerificationIntent::kChangePassword;
}
struct VerificationIntent {
  enum class Tag { kLoggedOutIntent, kLoggedInIntent };
  std::variant<LoggedOutVerificationIntent, LoggedInVerificationIntent> intent;
  static Ptr<VerificationIntent> NewLoggedOutIntent(LoggedOutVerificationIntent value) {
    return VerificationIntent{value};
  }
  Tag which() const { return static_cast<Tag>(intent.index()); }
  auto get_logged_out_intent() const { return std::get<0>(intent); }
  auto get_logged_in_intent() const { return std::get<1>(intent); }
};
using VerificationIntentPtr = Ptr<VerificationIntent>;
template<class Intent> struct Verification {
  Intent intent;
  std::string verified_email;
  static Ptr<Verification> New(Intent value, std::string email) { return Verification{value, email}; }
  bool operator==(const Verification&) const = default;
};
using LoggedOutVerification = Verification<LoggedOutVerificationIntent>;
using LoggedOutVerificationPtr = Ptr<LoggedOutVerification>;
using LoggedInVerificationPtr = Ptr<Verification<LoggedInVerificationIntent>>;
struct LoggedOutState {
  LoggedOutVerificationPtr verification;
  static Ptr<LoggedOutState> New(LoggedOutVerificationPtr v) { return LoggedOutState{v}; }
  bool operator==(const LoggedOutState&) const = default;
};
struct LoggedInState {
  std::string email;
  LoggedInVerificationPtr verification;
  static Ptr<LoggedInState> New(std::string email, LoggedInVerificationPtr v) {
    return LoggedInState{email, v};
  }
  bool operator==(const LoggedInState&) const = default;
};
struct AccountState {
  enum class Tag { kLoggedOut, kLoggedIn };
  std::variant<Ptr<LoggedOutState>, Ptr<LoggedInState>> state;
  static Ptr<AccountState> NewLoggedOut(Ptr<LoggedOutState> value) { return AccountState{value}; }
  static Ptr<AccountState> NewLoggedIn(Ptr<LoggedInState> value) { return AccountState{value}; }
  Tag which() const { return static_cast<Tag>(state.index()); }
  bool is_logged_out() const { return which() == Tag::kLoggedOut; }
  bool is_logged_in() const { return which() == Tag::kLoggedIn; }
  auto get_logged_out() const { return std::get<0>(state); }
  bool operator==(const AccountState&) const = default;
};
using AccountStatePtr = Ptr<AccountState>;
struct AuthenticationObserver {
  virtual ~AuthenticationObserver() = default;
  virtual void OnAccountStateChanged(AccountStatePtr) = 0;
};
struct Authentication {
  virtual ~Authentication() = default;
  virtual void AddObserver(mojo::PendingRemote<AuthenticationObserver>) = 0;
};
}  // namespace brave_account::mojom
