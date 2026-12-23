// Controlled in-memory tables. Reads run in FIFO order. Conversion writes
// are posted, so actual navigation can interleave before the write completes.
// No URL matching, attribution, deduplication or observer behavior here.
#pragma once
namespace brave_ads {
namespace database {
inline CampaignConversionList campaigns;
inline AdEventList events;
inline void SaveCampaignConversions(const CampaignConversionList& rows) {
  campaigns.insert(campaigns.end(), rows.begin(), rows.end());
}
namespace table {
// Both tables are const members of Conversions. GCC 13 requires user-provided
// constructors when the release constructor default-initializes them.
struct CampaignConversions {
  CampaignConversions() {}
  template<class Callback> void GetActive(Callback reply) const { GetUnexpired(std::move(reply)); }
  template<class Callback> void GetUnexpired(Callback reply) const {
    auto current = campaigns;
    std::erase_if(current, [](const auto& item) { return item.expire_at < base::Time::Now(); });
    base::test::tasks.push_back([current = std::move(current), reply = std::move(reply)]() mutable {
      std::move(reply)(true, current);
    });
  }
};
struct AdEvents {
  AdEvents() {}
  template<class Callback> void GetUnexpired(Callback reply) const {
    GetUnexpired(base::Days(30), std::move(reply));
  }
  template<class Callback> void GetUnexpired(base::TimeDelta window, Callback reply) const {
    base::test::tasks.push_back([window, reply = std::move(reply)]() mutable {
      auto current = events;
      std::erase_if(current, [window](const auto& item) {
        return item.created_at < base::Time::Now() - window;
      });
      std::move(reply)(true, current);
    });
  }
};
}  // namespace table
}  // namespace database
template<class Callback> void RecordAdEvent(AdEventInfo event, Callback reply) {
  base::test::tasks.push_back([event = std::move(event), reply = std::move(reply)]() mutable {
    database::events.push_back(event);
    std::move(reply)(true);
  });
}
namespace test {
void RecordAdEvent(const AdInfo& ad, mojom::ConfirmationType type) {
  database::events.push_back(RebuildAdEvent(ad, type, base::Time::Now()));
}
void RecordAdEvents(const AdInfo& ad, std::initializer_list<mojom::ConfirmationType> types) {
  for (auto type : types) RecordAdEvent(ad, type);
}
template<class Callback> void GetAll(Callback reply) {
  base::test::tasks.push_back([reply] { reply(true, database::events); });
}
// No downstream Account is attached. The upstream methods pass the token
// budget to an account fixture, independently of the conversion assertions.
void MockTokenGenerator(size_t count) { CHECK(count > 0); }
bool HasPendingTasks() { return !base::test::tasks.empty(); }
void AdvanceClockBy(base::TimeDelta delta) { base::Time::current_day += delta.days; }
}  // namespace test
}  // namespace brave_ads
