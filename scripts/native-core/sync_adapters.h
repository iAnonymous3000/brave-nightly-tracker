// Support the types used by Chromium's sync tables and list conversions.
// The types, table entries, policies, mappings and selectors come from source.
#pragma once
#include "adapters.h"

namespace base {
template <class E, E First, E Last> class EnumSet {
  std::array<bool, static_cast<size_t>(Last) + 1> flags{};
 public:
  constexpr EnumSet() = default;
  constexpr EnumSet(std::initializer_list<E> values) {
    for (auto v : values) Put(v);
  }
  constexpr bool operator==(const EnumSet&) const = default;
  bool empty() const { return std::ranges::find(flags, true) == flags.end(); }
  bool Has(E v) const { return flags.at(static_cast<size_t>(v)); }
  constexpr void Put(E v) { flags.at(static_cast<size_t>(v)) = true; }
  void Remove(E v) { flags.at(static_cast<size_t>(v)) = false; }
  static EnumSet FromRange(E lo, E hi) {
    EnumSet result;
    for (int i = static_cast<int>(lo); i <= static_cast<int>(hi); ++i)
      result.Put(static_cast<E>(i));
    return result;
  }
  static EnumSet All() { return FromRange(First, Last); }
  struct Iterator {
    const EnumSet* owner;
    size_t i;
    void seek() {
      while (i < owner->flags.size() && !owner->flags[i]) ++i;
    }
    E operator*() const { return static_cast<E>(i); }
    void operator++() { ++i; seek(); }
    bool operator==(const Iterator&) const = default;
  };
  Iterator begin() const {
    Iterator it{this, 0};
    it.seek();
    return it;
  }
  Iterator end() const { return {this, flags.size()}; }
};
template <class Set> Set Difference(Set a, const Set& b) {
  for (auto value : b) a.Remove(value);
  return a;
}

struct Value {
  std::string data;
  bool is_string() const { return true; }  // The fixture uses only strings.
  const std::string& GetString() const { return data; }
  bool operator==(const Value&) const = default;
};
class ListValue {
  std::vector<Value> values;
 public:
  ListValue& Append(std::string item) {
    values.push_back({item});
    return *this;
  }
  auto begin() const { return values.begin(); }
  auto end() const { return values.end(); }
  bool operator==(const ListValue&) const = default;
};
struct FeatureList {
  static bool GetInstance() { return true; }
  static bool IsEnabled(bool enabled) { return enabled; }
};
}  // namespace base
namespace syncer {
inline constexpr bool kSpellcheckSeparateLocalAndAccountDictionaries = false;
}

// Only the registration of user-selectable boolean preferences is exercised.
// Missing or duplicate registrations are errors, never default false.
#define DCHECK(expr) CHECK(expr)
namespace syncer {
class PrefRegistrySimple {
  std::unordered_map<std::string, bool> values;
 public:
  void RegisterBooleanPref(const char* name, bool value) {
    CHECK(values.emplace(name, value).second);
  }
  bool GetBoolean(const char* name) const { return values.at(name); }
};
enum class UserSelectableType;
struct SyncPrefs {
  static const char* GetPrefNameForTypeForTesting(UserSelectableType);
  static const char* GetPrefNameForType(UserSelectableType);
  static void RegisterTypeSelectedPref(PrefRegistrySimple*, UserSelectableType);
  static void RegisterProfilePrefs(PrefRegistrySimple*);
};
class SyncPrefsTest : public testing::Test {
 protected:
  PrefRegistrySimple pref_service_;
  SyncPrefsTest() { SyncPrefs::RegisterProfilePrefs(&pref_service_); }
};
}  // namespace syncer
