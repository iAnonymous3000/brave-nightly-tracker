// Synthetic empty results for the unrelated fields requested by
// BuildAdsInternals. No substitution for the order extraction JSON builders.
#pragma once
namespace base {
struct RepeatingClosure {
  std::function<void()> call;
  void Run() { call(); }
};
template<class Done> RepeatingClosure BarrierClosure(size_t count, Done done) {
  auto remaining = std::make_shared<size_t>(count);
  auto callback = std::make_shared<Done>(std::move(done));
  return {[remaining, callback] {
    CHECK(*remaining > 0);
    if (--*remaining == 0) std::move(*callback)();
  }};
}
namespace test {
auto IsJson(const std::string& json) {
  return ::testing::Eq(Value(nlohmann::json::parse(json)));
}
}
}
namespace brave_ads {
using GetInternalsCallback = base::OnceCallback<void(std::optional<base::DictValue>)>;
using SegmentList = std::vector<std::string>;
using CreativeNewTabPageAdList = std::vector<AdInfo>;
using CreativeNotificationAdList = std::vector<AdInfo>;
namespace database::table {
struct EmptyCreativeTable {
  template<class Callback> void GetAll(Callback reply) {
    std::move(reply)(true, SegmentList{}, std::vector<AdInfo>{});
  }
};
using CreativeNotificationAds = EmptyCreativeTable;
using CreativeNewTabPageAds = EmptyCreativeTable;
}
struct DiagnosticManager {
  template<class F> static void GetConfirmationQueue(F f) { std::move(f)(true, base::ListValue{}); }
  template<class F> static void GetPaymentTokens(F f) { std::move(f)(true, base::ListValue{}); }
  template<class F> static void GetNotificationAdCampaigns(F f) { std::move(f)(true, 0, base::ListValue{}); }
  template<class F> static void GetNewTabPageAdCampaigns(F f) { std::move(f)(true, 0, base::ListValue{}); }
  template<class F> static void GetConditionMatchers(F f) { std::move(f)(true, base::ListValue{}); }
  template<class F> static void GetTransactions(F f) { std::move(f)(true, base::ListValue{}); }
};
namespace mojom { enum class ReactionType { kLiked, kDisliked }; }
using ReactionMap = std::map<std::string, mojom::ReactionType>;
using ReactionSet = std::set<std::string>;
struct Reactions {
  ReactionMap Ads() const { return {}; }
  ReactionMap Segments() const { return {}; }
  ReactionSet SavedAds() const { return {}; }
  ReactionSet MarkedAdsAsInappropriate() const { return {}; }
};
Reactions GetReactions() { return {}; }
template<class T> std::string_view ToString(T) { return "fixture"; }
constexpr char kUntargetedSegment[] = "untargeted";
constexpr base::FeatureParam<base::TimeDelta> kAdHistoryRetentionPeriod{nullptr, "history", base::Days(30)};
namespace prefs {
enum TimePref { kFirstRunAt, kGracePeriod, kNextPaymentTokenRedemptionAt };
}
base::Time GetProfileTimePref(prefs::TimePref) { return {}; }
base::Time GetLocalStateTimePref(prefs::TimePref) { return {}; }
base::TimeDelta GetProfileTimeDeltaPref(prefs::TimePref) { return {}; }
}  // namespace brave_ads
