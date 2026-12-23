// Generic vector storage for synthetic fixture data. Keep duplicate adds
// visible so a broken migrator cannot silently pass a deduplication test.
#pragma once
#include "fixture.h"

namespace password_manager {
class PasswordStoreInterface;
using Reply = base::expected<std::vector<StoredCredential>, PasswordStoreBackendError>;
struct PasswordStoreConsumer {
  virtual ~PasswordStoreConsumer() = default;
  virtual void OnGetPasswordStoreResultsOrErrorFrom(PasswordStoreInterface*, Reply) = 0;
};
using Consumer = base::WeakPtr<PasswordStoreConsumer>;
struct PasswordStoreInterface {
  virtual ~PasswordStoreInterface() = default;
  virtual void GetAllLogins(Consumer) = 0;
  virtual void AddLogins(std::vector<StoredCredential>, base::OnceClosure) = 0;
  virtual void UpdateLogins(std::vector<StoredCredential>, base::OnceClosure) = 0;
  virtual void RemoveLogin(const base::Location&, const StoredCredential&) = 0;
};
class TestPasswordStore : public PasswordStoreInterface,
                          public std::enable_shared_from_this<TestPasswordStore> {
  std::vector<StoredCredential> rows;
  bool active = false;

  void Post(base::OnceClosure task) {
    if (active) base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE, std::move(task));
  }
 public:
  const IsAccountStore account;
  explicit TestPasswordStore(IsAccountStore where = IsAccountStore(false)) : account(where) {}
  void Init() { active = true; }
  void ShutdownOnUIThread() { active = false; }
  void GetAllLogins(Consumer consumer) override {
    Post([this, consumer] {
      if (consumer) consumer->OnGetPasswordStoreResultsOrErrorFrom(this, rows);
    });
  }
  void AddLogin(const StoredCredential& row, base::OnceClosure done) {
    AddLogins({row}, std::move(done));
  }
  void AddLogins(std::vector<StoredCredential> incoming, base::OnceClosure done) override {
    Post([this, incoming, done]() mutable {
      rows.insert(rows.end(), incoming.begin(), incoming.end());
      done.Run();
    });
  }
  void UpdateLogins(std::vector<StoredCredential> incoming, base::OnceClosure done) override {
    Post([this, incoming, done]() mutable {
      for (const auto& row : incoming) {
        auto it = std::ranges::find_if(rows, [&](const auto& old) {
          return AreStoredCredentialUniqueKeysEqual(old, row);
        });
        REQUIRE(it != rows.end());
        *it = row;
      }
      done.Run();
    });
  }
  void RemoveLogin(const base::Location&, const StoredCredential& row) override {
    Post([this, row] {
      std::erase_if(rows, [&](const auto& old) { return AreStoredCredentialUniqueKeysEqual(old, row); });
    });
  }
};

inline auto GetAllLoginsSync(TestPasswordStore* store) {
  struct Collector : PasswordStoreConsumer {
    base::test::TestFuture<void> ready;
    std::map<std::string, std::vector<PasswordForm>> groups;
    void OnGetPasswordStoreResultsOrErrorFrom(PasswordStoreInterface*, Reply reply) override {
      REQUIRE(reply.has_value());
      for (const auto& row : *reply) groups[row.signon_realm].push_back(row);
      ready.GetCallback()();
    }
  } collector;
  base::WeakPtrFactory<Collector> weak{&collector};
  store->GetAllLogins(weak.GetWeakPtr());
  REQUIRE(collector.ready.Wait());
  return collector.groups;
}
template <class Context, class Store, class... Args>
auto BuildPasswordStoreWithArgs(Args... args) {
  TestPasswordStore* ptr = new Store(args...);
  return std::shared_ptr<TestPasswordStore>(ptr);
}
template <class Context, class Store> auto BuildPasswordStore() {
  return BuildPasswordStoreWithArgs<Context, Store>();
}
}  // namespace password_manager

// Two independently owned store slots and a per-case user data map are the
// only profile functionality. The test doubles can be installed in either.
using FixtureStore = std::shared_ptr<password_manager::TestPasswordStore>;
class Profile : public base::SupportsUserData {
 public:
  FixtureStore account_store, profile_store;
};
using TestingProfile = Profile;
struct TestingBrowserProcess {
  static std::nullptr_t GetGlobal() { return nullptr; }
};
struct TestingProfileManager {
  Profile fixture;
  explicit TestingProfileManager(std::nullptr_t) {}
  bool SetUp() { return fixture.items.empty(); }
  Profile* CreateTestingProfile(const char*) { return &fixture; }
};
enum class ServiceAccessType { EXPLICIT_ACCESS };
template <bool Account> struct StoreFactory {
  static auto GetInstance() { static StoreFactory instance; return &instance; }
  static FixtureStore& Slot(Profile* p) { return Account ? p->account_store : p->profile_store; }
  template <class Factory> auto SetTestingFactoryAndUse(Profile* p, Factory factory) {
    auto store = factory();
    REQUIRE(store->account.value() == Account && !Slot(p));
    Slot(p) = store;
    return store;
  }
  static FixtureStore GetForProfile(Profile* p, ServiceAccessType) { return Slot(p); }
};
using ProfilePasswordStoreFactory = StoreFactory<false>;
using AccountPasswordStoreFactory = StoreFactory<true>;
inline FixtureStore CreateAndUseTestPasswordStore(Profile* p) {
  return p->profile_store = std::make_shared<password_manager::TestPasswordStore>();
}
inline FixtureStore CreateAndUseTestAccountPasswordStore(Profile* p) {
  return p->account_store = std::make_shared<password_manager::TestPasswordStore>(
      password_manager::IsAccountStore(true));
}
