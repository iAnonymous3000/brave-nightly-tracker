// In-memory records for the pinned Ads Mojom fields and schema.org values.
// The release's actual builders populate them and Brave's extractor reads them.
#pragma once
#include <charconv>

namespace schema_org::mojom {
struct Entity;
struct Property;
struct Values;
using EntityPtr = std::unique_ptr<Entity>;
using PropertyPtr = std::unique_ptr<Property>;
using ValuesPtr = std::unique_ptr<Values>;
struct Entity {
  std::string type;
  std::vector<PropertyPtr> properties;
  static EntityPtr New();
};
struct Property {
  std::string name;
  ValuesPtr values;
  static PropertyPtr New();
};
struct Values {
  using Entities = std::vector<EntityPtr>;
  using Strings = std::vector<std::string>;
  using Longs = std::vector<int64_t>;
  using Bools = std::vector<bool>;
  std::variant<Entities, Strings, Longs, Bools> data;
  static ValuesPtr NewEntityValues(Entities v) { return std::make_unique<Values>(Values{std::move(v)}); }
  static ValuesPtr NewStringValues(Strings v) { return std::make_unique<Values>(Values{std::move(v)}); }
  static ValuesPtr NewLongValues(Longs v) { return std::make_unique<Values>(Values{std::move(v)}); }
  static ValuesPtr NewBoolValues(Bools v) { return std::make_unique<Values>(Values{std::move(v)}); }
  bool is_entity_values() const { return std::holds_alternative<Entities>(data); }
  bool is_string_values() const { return std::holds_alternative<Strings>(data); }
  bool is_long_values() const { return std::holds_alternative<Longs>(data); }
  bool is_bool_values() const { return std::holds_alternative<Bools>(data); }
  Entities& get_entity_values() { return std::get<Entities>(data); }
  Strings& get_string_values() { return std::get<Strings>(data); }
  Longs& get_long_values() { return std::get<Longs>(data); }
  Bools& get_bool_values() { return std::get<Bools>(data); }
};
inline EntityPtr Entity::New() { return std::make_unique<Entity>(); }
inline PropertyPtr Property::New() { return std::make_unique<Property>(); }
}  // namespace schema_org::mojom
namespace blink::mojom {
struct WebPage {
  std::vector<schema_org::mojom::EntityPtr> entities;
  static auto New() { return std::make_unique<WebPage>(); }
};
using WebPagePtr = std::unique_ptr<WebPage>;
}
namespace brave_ads::mojom {
struct CampaignConversionInfo {
  std::optional<std::string> checkout_url_pattern, thank_you_url_pattern;
  bool should_extract_id = false, should_extract_value = false;
  base::TimeDelta observation_window;
  static auto New() { return std::make_unique<CampaignConversionInfo>(); }
};
using CampaignConversionInfoPtr = std::unique_ptr<CampaignConversionInfo>;
struct CreativeSearchResultAdInfo {
  AdType type = AdType::kSearchResultAd;
  std::string placement_id, creative_instance_id, creative_set_id, campaign_id, advertiser_id;
  GURL target_url;
  std::string headline_text, description;
  double value = 0;
  CampaignConversionInfoPtr campaign_conversion;
  static auto New() { return std::make_unique<CreativeSearchResultAdInfo>(); }
};
using CreativeSearchResultAdInfoPtr = std::unique_ptr<CreativeSearchResultAdInfo>;
}  // namespace brave_ads::mojom

namespace base {
struct SortedUnique {};
inline constexpr SortedUnique sorted_unique{};
template<class T, size_t N> constexpr auto MakeFixedFlatSet(SortedUnique, const T (&items)[N]) {
  CHECK(std::is_sorted(items, items + N));
  return MakeFixedFlatSet<T>(items);
}
template<class T> struct CheckedNumeric {
  int64_t value;
  explicit CheckedNumeric(int64_t v) : value(v) {}
  bool AssignIfValid(T* result) const {
    if (!std::in_range<T>(value)) return false;
    *result = static_cast<T>(value);
    return true;
  }
};
inline std::string NumberToString(double value) { return std::to_string(value); }
inline bool StringToDouble(const std::string& text, double* out) {
  const auto end = text.data() + text.size();
  auto result = std::from_chars(text.data(), end, *out);
  return result.ec == std::errc{} && result.ptr == end;
}
inline std::string JoinString(const std::vector<std::string_view>& values, std::string_view sep) {
  return JoinString(std::vector<std::string>(values.begin(), values.end()), sep);
}
inline std::string EscapeAllExceptUnreserved(const std::string& value) {
  // Only already-unreserved input is allowed. No substitute for Chromium's
  // escaping function is tested or counted as a release result.
  CHECK(value.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        == std::string::npos);
  return value;
}
}  // namespace base
struct DiscardLog {
  template<class T> DiscardLog& operator<<(const T&) { return *this; }
};
#define VLOG(...) DiscardLog()
#define VLOG_IS_ON(...) false
