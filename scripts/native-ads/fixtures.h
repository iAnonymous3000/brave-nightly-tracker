// Stand-ins for browser services. This supplies deterministic inputs only.
// The reviewed Brave implementations decide eligibility, precedence,
// observation windows, resource state changes and order fields.
#pragma once
#include <array>
#include <gmock/gmock.h>
#include <gtest/gtest.h>
#include <libpsl.h>
#include "base.h"

namespace url { constexpr char kHttpsScheme[] = "https"; }
class GURL {
  std::string url_;
  std::string_view tail() const {
    if (url_.empty()) return {};
    return std::string_view(url_).substr(url_.find("://") + 3);
  }
 public:
  GURL() = default;
  explicit GURL(std::string url) : url_(std::move(url)) {
    // Only simple ASCII names, with no credentials, ports or IP literals.
    CHECK(url_.starts_with("https://") || url_.starts_with("http://") || url_.starts_with("chrome://"));
    CHECK(!host().empty() && host().find_first_not_of("abcdefghijklmnopqrstuvwxyz.-") == host().npos);
    CHECK(tail().find_first_of("@#: ") == tail().npos);
  }
  bool is_valid() const { return !host().empty(); }
  bool has_host() const { return !host().empty(); }
  bool SchemeIsCryptographic() const { return SchemeIs(url::kHttpsScheme); }
  bool SchemeIs(std::string_view scheme) const {
    return std::string_view(url_).substr(0, url_.find(':')) == scheme;
  }
  std::string_view host() const { return tail().substr(0, tail().find_first_of("/?")); }
  std::string_view path() const {
    auto value = tail().substr(0, tail().find('?')).substr(host().size());
    return value.empty() ? "/" : value;
  }
  bool has_query() const { return tail().contains('?'); }
  bool HostIsIPAddress() const { return false; }
  bool has_port() const { return false; }
  bool has_username() const { return false; }
  bool has_password() const { return false; }
  const std::string& spec() const { return url_; }
  auto operator<=>(const GURL&) const = default;
};
// Abort if the selected cases ever reach settings query parsing or HTTPS
// registry policy. Neither is exercised by the Recap methods.
namespace net {
struct QueryIterator {
  explicit QueryIterator(const GURL&) { std::abort(); }
  bool IsAtEnd() const { std::abort(); }
  void Advance() { std::abort(); }
  std::string_view GetKey() const { std::abort(); }
  std::string_view GetValue() const { std::abort(); }
};
}  // namespace net
namespace net::registry_controlled_domains {
enum Filter { INCLUDE_PRIVATE_REGISTRIES, EXCLUDE_UNKNOWN_REGISTRIES };
bool HostHasRegistryControlledDomain(std::string_view, Filter, Filter) { std::abort(); }
std::string GetDomainAndRegistry(const GURL& url, Filter) {
  std::string host(url.host());
  auto value = psl_registrable_domain(psl_builtin(), host.c_str());
  return value ? value : "";
}
std::string domain(const GURL& url) {
  auto value = GetDomainAndRegistry(url, INCLUDE_PRIVATE_REGISTRIES);
  return value.empty() ? std::string(url.host()) : value;
}
bool SameDomainOrHost(const GURL& a, const GURL& b, Filter) { return domain(a) == domain(b); }
}  // namespace net::registry_controlled_domains

// Require an explicit feature override. No assumptions about release defaults.
namespace brave_recap::features { inline std::optional<bool> kBraveRecap; }
namespace base {
struct FeatureList {
  static bool IsEnabled(std::optional<bool> feature) { return feature.value(); }
};
namespace test {
class ScopedFeatureList {
  std::optional<bool>* feature_ = nullptr;
  void Set(std::optional<bool>& feature, bool value) {
    CHECK(!feature_ && !feature.has_value());
    feature_ = &feature;
    feature = value;
  }
 public:
  ScopedFeatureList() = default;
  explicit ScopedFeatureList(std::optional<bool>& feature) { Set(feature, true); }
  void InitAndDisableFeature(std::optional<bool>& feature) { Set(feature, false); }
#if defined(TRACKER_CONVERSIONS)
  void InitAndEnableFeatureWithParameters(std::optional<bool>& feature,
                                          const std::map<std::string, std::string>& params) {
    CHECK(params.size() == 1 && !campaign_limit);
    campaign_limit = std::stoul(params.at("campaign_conversion_cap"));
    Set(feature, true);
  }
  ~ScopedFeatureList() { if (feature_) feature_->reset(); campaign_limit.reset(); }
#else
  ~ScopedFeatureList() { if (feature_) feature_->reset(); }
#endif
};
}  // namespace test
template<class T, size_t N> struct FixedSet {
  std::array<T, N> values;
  constexpr auto cbegin() const { return values.cbegin(); }
  constexpr auto cend() const { return values.cend(); }
  constexpr bool contains(const T& item) const {
    return std::find(values.begin(), values.end(), item) != values.end();
  }
};
template<class T, size_t N> constexpr auto MakeFixedFlatSet(const T (&items)[N]) {
  return FixedSet<T, N>{std::to_array(items)};
}
template<typename Source, typename Listener> class ScopedObservation {
  Listener* listener_;
  Source* source_ = nullptr;
 public:
  explicit ScopedObservation(Listener* listener) : listener_(listener) {}
  void Observe(Source* source) {
    CHECK(!source_);
    source_ = source;
    source->AddObserver(listener_);
  }
  ~ScopedObservation() {
    if (source_) source_->RemoveObserver(listener_);
  }
};
}  // namespace base

#include "tabs.h"

namespace brave_ads {
namespace mojom {
enum class AdType { kUndefined, kNewTabPageAd, kNotificationAd, kSearchResultAd };
enum class ConfirmationType { kClicked, kViewedImpression, kServedImpression
#if defined(TRACKER_CONVERSIONS)
  , kConversion
#endif
};
// Value containers only. The actual conversion and ordering logic runs in
// order_extraction_patterns_util.cc, without Mojo serialization or transport.
struct OrderExtractionSelectorInfo {
  std::string selector;
  std::optional<std::string> attribute_name, pattern, validation_pattern;
  static auto New() { return std::make_unique<OrderExtractionSelectorInfo>(); }
};
using OrderExtractionSelectorInfoPtr = std::unique_ptr<OrderExtractionSelectorInfo>;
struct OrderIdExtractionPatternsInfo {
  std::vector<OrderExtractionSelectorInfoPtr> selectors;
  std::vector<std::string> regexes;
  uint32_t max_combined_text_length_to_search = 0, number_of_descendant_levels_to_search = 0;
  std::optional<std::string> validation_pattern;
  static auto New() { return std::make_unique<OrderIdExtractionPatternsInfo>(); }
};
using OrderIdExtractionPatternsInfoPtr = std::unique_ptr<OrderIdExtractionPatternsInfo>;
struct OrderValueExtractionPatternsInfo {
  std::vector<OrderExtractionSelectorInfoPtr> selectors;
  base::flat_map<std::string, std::string> currency_regexes;
  std::vector<std::string> keyword_regexes;
  uint32_t number_of_ancestor_levels_to_search = 0;
  static auto New() { return std::make_unique<OrderValueExtractionPatternsInfo>(); }
};
using OrderValueExtractionPatternsInfoPtr = std::unique_ptr<OrderValueExtractionPatternsInfo>;
}
#if defined(TRACKER_CONVERSIONS)
#include "event_records.h"
#else
struct AdInfo { mojom::AdType type; };
struct AdEventInfo {
  mojom::AdType type;
  mojom::ConfirmationType confirmation_type;
  std::string creative_instance_id, creative_set_id, campaign_id, advertiser_id, segment;
  std::optional<base::Time> created_at;
};
using AdEventList = std::vector<AdEventInfo>;
AdEventInfo BuildAdEvent(const AdInfo& ad, mojom::ConfirmationType confirmation, base::Time at) {
  return {ad.type, confirmation, "creative", "set", "campaign", "advertiser", "segment", at};
}
#endif
bool IsNotificationAdsEnabled() { return true; }
bool IsNewTabPageAdsEnabled() { return false; }
bool IsSponsoredAdsEnabled() { return false; }
bool UserHasJoinedBraveRewards() { return true; }

namespace prefs { constexpr char kOrderExtractionPatternsConfig[] = "fixture.order"; }
class AdsClient : public TabNotifications {
  std::map<std::string, base::Value> prefs_;
 public:
  std::optional<base::Value> GetProfilePref(const std::string& key) const {
    if (prefs_.contains(key)) return prefs_.at(key);
    return std::nullopt;
  }
  void SetProfilePref(const std::string& key, base::Value value) { prefs_[key] = std::move(value); }
  void ClearProfilePref(const std::string& key) { prefs_.erase(key); }
  void NotifySponsoredContentComponentDidChange(base::optional_ref<const base::DictValue> value) {
    Notify(&AdsClientNotifierObserver::OnNotifySponsoredContentComponentDidChange, value);
  }
  void NotifyDidUnregisterSponsoredContentComponent() {
    Notify(&AdsClientNotifierObserver::OnNotifyDidUnregisterSponsoredContentComponent);
  }
};
AdsClient& GetAdsClient() {
  static AdsClient client;
  return client;
}
base::DictValue GetProfileDictPref(const std::string& key) {
  auto value = GetAdsClient().GetProfilePref(key);
  return value ? value->GetDict() : base::DictValue();
}
namespace test {
#if defined(TRACKER_CONVERSIONS)
void ResetConversions();
void StartConversions();
bool HasPendingTasks();
void AdvanceClockBy(base::TimeDelta);
#endif
class TestBase : public testing::Test {
 protected:
  AdsClient& ads_client_notifier_ = GetAdsClient();
  void SetUp() override {
    ASSERT_TRUE(ads_client_notifier_.empty());
    ads_client_notifier_ = {};
#if defined(TRACKER_CONVERSIONS)
    StartConversions();
#endif
  }
  ~TestBase() override { GlobalState::GetInstance()->Reset(); }
#if defined(TRACKER_CONVERSIONS)
  void TearDown() override { ResetConversions(); }
  bool HasPendingTasks() const { return test::HasPendingTasks(); }
  void AdvanceClockBy(base::TimeDelta delta) { test::AdvanceClockBy(delta); }
#endif
};
void SetProfileDictPrefValue(const std::string& key, const base::DictValue& value) {
  GetAdsClient().SetProfilePref(key, value);
}
#if !defined(TRACKER_CONVERSIONS)
AdInfo BuildAd(mojom::AdType type, bool use_random_uuids) {
  CHECK(!use_random_uuids);
  return {type};
}
#endif
base::Time Now() { return base::Time::Now(); }
base::FilePath ResourceComponentsDataPath() {
  return {"brave/components/brave_ads/core/test/data/resources/components"};
}
}  // namespace test
}  // namespace brave_ads
