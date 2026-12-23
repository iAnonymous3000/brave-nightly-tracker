// Only the Chromium value, string and container interfaces used by the
// pinned tests. No selector parsing, currency rules or expected outcomes.
#pragma once

#include <algorithm>
#include <climits>
#include <fstream>
#include <iostream>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <variant>
#include <fnmatch.h>
#include <nlohmann/json.hpp>
#include <re2/re2.h>

#define CHECK(condition) do { if (!(condition)) std::abort(); } while (0)
#define CHECK_NE(a,b) CHECK((a) != (b))
#define NOTREACHED() throw std::logic_error("unreachable"), std::cerr
#define BLOG(...) static_cast<void>(0)
#define BASE_DECLARE_FEATURE(name) inline constexpr int name = 0

namespace base {
template<class T> struct optional_ref : std::optional<std::remove_const_t<T>> {
  using Value = std::optional<std::remove_const_t<T>>;
  using Value::Value;
  optional_ref(const Value& value) : Value(value) {}
  Value CopyAsOptional() const { return *this; }
};
#if defined(TRACKER_CONVERSIONS)
inline std::optional<size_t> campaign_limit;
#endif
template<class T> struct FeatureParam {
  const int* feature;
  const char* key;
  T initial;
  T Get() const {
#if defined(TRACKER_CONVERSIONS)
    if constexpr (std::is_same_v<T, size_t>) {
      if (std::string_view(key) == "campaign_conversion_cap") return campaign_limit.value_or(initial);
    }
#endif
    return initial;
  }
};
template<class T> struct NoDestructor {
  T value;
  const T& operator*() const { return value; }
};
template<class T> struct span : std::span<T> {
  using std::span<T>::span;
#if defined(TRACKER_CONVERSIONS)
  auto cend() const { return this->end(); }
#endif
  span(std::initializer_list<std::remove_const_t<T>> values)
      : std::span<T>(values.begin(), values.size()) {}
};
template<class T> span(const std::vector<T>&) -> span<const T>;
template<class T> using flat_set = std::set<T>;
template<class Map, class Key> auto* FindOrNull(Map& map, const Key& key) {
  auto it = map.find(key);
  return it == map.end() ? nullptr : &it->second;
}
template<class T> void Extend(std::vector<T>& dst, span<const T> src) {
  dst.insert(dst.end(), src.begin(), src.end());
}
template<class T> T saturated_cast(int value) {
  static_assert(std::is_same_v<T, uint32_t>);
  return static_cast<uint32_t>(std::max(value, 0));
}
template<class K, class V> struct flat_map : std::map<K, V> {
  using std::map<K, V>::map;
  template<class Key> V& operator[](Key&& key) {
    return std::map<K, V>::operator[](K(std::forward<Key>(key)));
  }
};

inline std::string NumberToString(int n) { return std::to_string(n); }
inline std::string StrCat(std::initializer_list<std::string_view> pieces) {
  std::string result;
  for (auto piece : pieces) result += piece;
  return result;
}
inline std::string JoinString(const std::vector<std::string>& pieces, std::string_view sep) {
  std::string result;
  for (size_t i = 0; i < pieces.size(); ++i) {
    if (i) result += sep;
    result += pieces[i];
  }
  return result;
}
inline void ReplaceChars(std::string_view text, std::string_view chars,
                         std::string_view replacement, std::string* result) {
  result->clear();
  for (char c : text) {
    if (chars.find(c) == std::string_view::npos) *result += c;
    else *result += replacement;
  }
}
inline bool MatchPattern(const std::string& text, const std::string& pattern) {
  // Pinned URL tests use only literal ASCII and '*' wildcards.
  CHECK(pattern.find_first_of("[]?\\") == std::string::npos);
  return fnmatch(pattern.c_str(), text.c_str(), 0) == 0;
}

struct TimeDelta {
  int days = 0;
  constexpr int InDays() const { return days; }
  bool is_negative() const { return days < 0; }
  bool operator==(const TimeDelta&) const = default;
};
constexpr TimeDelta Days(int n) { return {n}; }
struct Time {
  int day;
#if defined(TRACKER_CONVERSIONS)
  static inline int current_day = 100;
  static Time Now() { return {current_day}; }
  bool is_null() const { return day == 0; }
  double InSecondsFSinceUnixEpoch() const { return day * 86400.0; }
#else
  static Time Now() { return {100}; }
#endif
  Time operator+(TimeDelta delta) const { return {day + delta.days}; }
  Time operator-(TimeDelta delta) const { return {day - delta.days}; }
  auto operator<=>(const Time&) const = default;
};

class DictValue;
class ListValue;
class Value {
  std::variant<std::monostate, int, std::string, std::shared_ptr<const DictValue>,
#if defined(TRACKER_CONVERSIONS)
               bool, double,
#endif
               std::shared_ptr<const ListValue>> data;
 public:
  Value() = default;
  Value(int n) : data(n) {}
#if defined(TRACKER_CONVERSIONS)
  Value(bool flag) : data(flag) {}
  Value(double n) : data(n) {}
  Value(std::string_view text) : data(std::string(text)) {}
  Value(const char* text) : data(std::string(text)) {}
#endif
  Value(const std::string& text) : data(text) {}
  Value(const DictValue& dict);
  Value(const ListValue& list);
  explicit Value(const nlohmann::json& json);
  const DictValue* GetIfDict() const {
    auto p = std::get_if<std::shared_ptr<const DictValue>>(&data);
    return p ? p->get() : nullptr;
  }
  const ListValue* GetIfList() const {
    auto p = std::get_if<std::shared_ptr<const ListValue>>(&data);
    return p ? p->get() : nullptr;
  }
  std::optional<std::string_view> GetIfStr() const {
    if (auto p = std::get_if<std::string>(&data)) return *p;
    return std::nullopt;
  }
  std::optional<int> GetIfInt() const {
    if (auto p = std::get_if<int>(&data)) return *p;
    return std::nullopt;
  }
  bool is_dict() const { return GetIfDict() != nullptr; }
  const DictValue& GetDict() const { CHECK(is_dict()); return *GetIfDict(); }
  bool operator==(const Value& other) const;
};

class ListValue : public std::vector<Value> {
 public:
  ListValue& Append(Value value) {
    push_back(std::move(value));
    return *this;
  }
};
class DictValue : public std::map<std::string, Value, std::less<>> {
 public:
  DictValue Clone() const { return *this; }
  void Merge(DictValue value) {
    // Pinned payloads merge disjoint keys only.
    merge(value);
    CHECK(value.empty());
  }
#if defined(TRACKER_CONVERSIONS)
  const ListValue* FindList(std::string_view key) const {
    auto p = Find(key);
    return p ? p->GetIfList() : nullptr;
  }
  DictValue& Set(std::string_view name, Value value) {
    std::string key(name);
#else
  DictValue& Set(std::string key, Value value) {
#endif
    insert_or_assign(std::move(key), std::move(value));
    return *this;
  }
  const Value* Find(std::string_view key) const {
    auto it = find(key);
    return it == end() ? nullptr : &it->second;
  }
  const DictValue* FindDict(std::string_view key) const {
    auto p = Find(key);
    return p ? p->GetIfDict() : nullptr;
  }
  std::optional<std::string_view> FindStr(std::string_view key) const {
    auto p = Find(key);
    return p ? p->GetIfStr() : std::nullopt;
  }
  std::optional<int> FindInt(std::string_view key) const {
    auto p = Find(key);
    return p ? p->GetIfInt() : std::nullopt;
  }
};

inline Value::Value(const DictValue& dict) : data(std::make_shared<DictValue>(dict)) {}
inline Value::Value(const ListValue& list) : data(std::make_shared<ListValue>(list)) {}
inline Value::Value(const nlohmann::json& json) {
  if (json.is_object()) {
    auto dict = std::make_shared<DictValue>();
    for (const auto& [key, value] : json.items()) dict->emplace(key, Value(value));
    data = dict;
  } else if (json.is_array()) {
    auto list = std::make_shared<ListValue>();
    for (const auto& value : json) list->emplace_back(value);
    data = list;
  } else if (json.is_string()) data = json.get<std::string>();
#if defined(TRACKER_CONVERSIONS)
  else if (json.is_boolean()) data = json.get<bool>();
#endif
  else if (json.is_number_integer()) {
    const auto value = json.get<int64_t>();
    CHECK(value >= INT_MIN && value <= INT_MAX);
    data = static_cast<int>(value);
  }
}
inline bool Value::operator==(const Value& other) const {
  if (auto p = GetIfDict()) return other.is_dict() && *p == other.GetDict();
  if (auto p = GetIfList()) return other.GetIfList() && *p == *other.GetIfList();
  return data == other.data;
}
struct FilePath {
  std::string path;
  FilePath AppendASCII(const std::string& name) const { return {path + "/" + name}; }
};
namespace test {
inline DictValue ParseJsonDict(const std::string& text) {
  return Value(nlohmann::json::parse(text)).GetDict();
}
inline DictValue ParseJsonDictFromFile(const FilePath& path) {
  std::ifstream stream(path.path);
  return Value(nlohmann::json::parse(stream)).GetDict();
}
inline ListValue ParseJsonList(const std::string& text) {
  Value value(nlohmann::json::parse(text));
  CHECK(value.GetIfList());
  return *value.GetIfList();
}
}  // namespace test
}  // namespace base

// Ubuntu's RE2 may use StringPiece instead of Chromium's std::string_view.
// Forward all compilation and matching to the real linked RE2 library.
namespace brave_ads::re2 {
template<class Result, class Text, class... Args>
std::remove_cvref_t<Text> text_type(Result (*)(Text, Args...));
using TextView = decltype(text_type(&::re2::RE2::PartialMatchN));
class RE2 {
  ::re2::RE2 inner;
  static TextView piece(std::string_view s) { return TextView(s.data(), s.size()); }
 public:
  using Arg = ::re2::RE2::Arg;
  static constexpr auto Quiet = ::re2::RE2::Quiet;
  RE2(std::string_view pattern, ::re2::RE2::CannedOptions opts) : inner(piece(pattern), opts) {}
  bool ok() const { return inner.ok(); }
  int NumberOfCapturingGroups() const { return inner.NumberOfCapturingGroups(); }
  static bool PartialMatch(std::string_view text, const RE2& r) {
    return ::re2::RE2::PartialMatch(piece(text), r.inner);
  }
  static bool FullMatch(std::string_view text, const RE2& r) {
    return ::re2::RE2::FullMatch(piece(text), r.inner);
  }
  static bool PartialMatchN(std::string_view text, const RE2& r, const Arg** args, int count) {
    return ::re2::RE2::PartialMatchN(piece(text), r.inner, args, count);
  }
  static bool FindAndConsume(std::string_view* text, const RE2& r, std::string* match) {
    auto remaining = piece(*text);
    bool found = ::re2::RE2::FindAndConsume(&remaining, r.inner, match);
    text->remove_prefix(text->size() - remaining.size());
    return found;
  }
};
}  // namespace brave_ads::re2
