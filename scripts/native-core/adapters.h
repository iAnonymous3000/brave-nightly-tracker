// Minimal value/container adapters for the selected standalone GoogleTests.
// No picker, filter, status-code decision or sync type mapping lives here.
#pragma once
#include <gtest/gtest.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdlib>
#include <functional>
#include <memory>
#include <numeric>
#include <optional>
#include <random>
#include <ranges>
#include <set>
#include <span>
#include <string>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#define CHECK(expr) GTEST_CHECK_(expr)
#define CHECK_LT(a, b) CHECK((a) < (b))
#define NOTREACHED() std::abort()
#define BUILDFLAG(flag) 0  // IS_ANDROID, IS_IOS, IS_CHROMEOS

namespace base {
using std::span;
template <class T> using FunctionRef = std::function<T>;

template <class T, size_t N> struct FlatSet {
  std::array<T, N> data;
  constexpr auto begin() const { return data.begin(); }
  constexpr auto end() const { return data.end(); }
  bool contains(const T& key) const {
    return std::ranges::find(data, key) != end();
  }
};
template <class T, size_t N> constexpr auto MakeFixedFlatSet(const T (&items)[N]) {
  auto data = std::to_array(items);
  std::ranges::sort(data);
  return FlatSet<T, N>{data};
}
template <class K, class V, size_t N> struct FlatMap {
  std::array<std::pair<K, V>, N> values;
  auto find(const K& key) const {
    return std::ranges::find(values, key, &std::pair<K, V>::first);
  }
  auto end() const { return values.end(); }
};
template <class K, class V, size_t N>
constexpr auto MakeFixedFlatMap(const std::pair<K, V> (&items)[N]) {
  return FlatMap<K, V, N>{std::to_array(items)};
}

template <class Map> const auto* FindOrNull(const Map& map, const std::string& key) {
  auto it = map.find(key);
  return it == map.end() ? nullptr : &it->second;
}
template <class Map> const auto* FindPtrOrNull(const Map& map, const std::string& key) {
  auto p = FindOrNull(map, key);
  return p ? p->get() : nullptr;
}
inline std::string StrCat(std::initializer_list<std::string> parts) {
  return std::accumulate(parts.begin(), parts.end(), std::string{});
}
inline auto NumberToString(size_t value) { return std::to_string(value); }
inline std::mt19937 generator{10417};  // Repeatable inputs, no system entropy.
inline double RandDouble() { return std::uniform_real_distribution<>(0, 1)(generator); }
inline int RandIntInclusive(int lo, int hi) {
  return std::uniform_int_distribution<>(lo, hi)(generator);
}
struct Time {
  int hours = 0;
  static Time Now() { return {24}; }
  int InHours() const { return hours; }
  Time operator-(Time rhs) const { return {hours - rhs.hours}; }
  bool operator>(Time rhs) const { return hours > rhs.hours; }
};
inline Time Hours(int n) { return {n}; }
}  // namespace base

namespace absl {
template <class T> using flat_hash_set = std::unordered_set<T>;
}

// All inputs here are already canonical example URLs assembled in the tests.
struct GURL {
  std::string url;
  const std::string& spec() const { return url; }
};

namespace brave_news {
namespace mojom {
// Value copies give the fixture the same independent ownership as Mojo Clone().
template <class T> struct Ptr {
  mutable std::optional<T> value;
  Ptr() = default;
  Ptr(std::nullptr_t) {}
  Ptr(T object) : value(std::move(object)) {}
  T* get() const { return value ? &*value : nullptr; }
  T* operator->() { return &value.value(); }
  const T* operator->() const { return &value.value(); }
  explicit operator bool() const { return value.has_value(); }
  bool is_null() const { return !value; }
  Ptr Clone() const { return *this; }
};
struct Signal {
  Ptr<Signal> Clone() const { return *this; }
  bool disabled;
  double subscribed_weight, visit_weight;
  unsigned article_count;
  static Ptr<Signal> New(bool d, double sw, double vw, unsigned n) {
    return Signal{d, sw, vw, n};
  }
};
struct LocaleInfo {
  std::string locale;
  std::vector<std::string> channels;
  static Ptr<LocaleInfo> New(std::string locale, unsigned, std::vector<std::string> channels) {
    return LocaleInfo{locale, channels};
  }
};
enum class UserEnabled { NOT_MODIFIED, ENABLED, DISABLED };
struct Publisher {
  std::string publisher_id;
  std::vector<Ptr<LocaleInfo>> locales;
  UserEnabled user_enabled_status{};
  static Ptr<Publisher> New() { return Publisher{}; }
};
struct FeedItemMetadata {
  GURL url;
  std::string publisher_id;
  double pop_score = 0;
  base::Time publish_time;
  static Ptr<FeedItemMetadata> New() { return FeedItemMetadata{}; }
  Ptr<FeedItemMetadata> Clone() const { return *this; }
};
using FeedItemMetadataPtr = Ptr<FeedItemMetadata>;
struct Article {
  FeedItemMetadataPtr data;
  static Ptr<Article> New(FeedItemMetadataPtr data, bool) { return Article{data}; }
};
struct Deal {
  static Deal New() { return {}; }
};
struct FeedItem {
  Ptr<Article> article;
  static Ptr<FeedItem> NewArticle(Ptr<Article> item) { return FeedItem{item}; }
  static Ptr<FeedItem> NewDeal(Deal) { return FeedItem{}; }
  bool is_article() const { return !article.is_null(); }
  const auto& get_article() const { return article; }
  Ptr<FeedItem> Clone() const { return *this; }
};
using FeedItemPtr = Ptr<FeedItem>;
}  // namespace mojom

using Publishers = std::unordered_map<std::string, mojom::Ptr<mojom::Publisher>>;
using Signals = std::unordered_map<std::string, mojom::Ptr<mojom::Signal>>;
using FeedItems = std::vector<mojom::FeedItemPtr>;
struct SubscriptionsSnapshot {};
namespace api::topics {
struct TopicArticle { TopicArticle Clone() const { return *this; } };
}
using TopicAndArticles = std::pair<api::topics::TopicArticle, std::vector<api::topics::TopicArticle>>;
using TopicsResult = std::vector<TopicAndArticles>;
constexpr char kTopNewsChannel[] = "Top News";

namespace features {
struct Parameter { double value; double Get() const { return value; } };
constexpr Parameter kBraveNewsPopScoreHalfLife{18};
constexpr Parameter kBraveNewsPopScoreMin{0.5};
constexpr Parameter kBraveNewsSourceVisitsMin{0.2};
}
}  // namespace brave_news
