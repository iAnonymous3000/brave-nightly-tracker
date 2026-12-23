// Included by fixtures.h inside brave_ads. Unique synthetic placement and
// campaign IDs for "random" fixtures keep the actual deduplication observable.
struct AdInfo {
  mojom::AdType type;
  std::string creative_instance_id, creative_set_id, campaign_id, advertiser_id, segment, placement_id;
  bool operator==(const AdInfo&) const = default;
};
struct AdEventInfo : AdInfo {
  mojom::ConfirmationType confirmation_type;
  std::optional<base::Time> created_at;
  bool has_order_id = false, has_order_value = false;
  GURL target_url{"https://example.test"};
  bool IsValid() const { return !campaign_id.empty() && created_at.has_value(); }
  bool operator==(const AdEventInfo&) const = default;
};
using AdEventList = std::vector<AdEventInfo>;
AdEventInfo RebuildAdEvent(const AdInfo& ad, mojom::ConfirmationType type, base::Time at) {
  return {ad, type, at};
}
namespace test {
AdInfo BuildAd(mojom::AdType type, bool unique) {
  CHECK(type == mojom::AdType::kNotificationAd);
  static unsigned sequence = 0;
  const auto id = std::to_string(unique ? ++sequence : 0);
  return {type, "creative" + id, "set" + id, "campaign" + id, "advertiser" + id,
          "segment" + id, "placement" + id};
}
}
