// Provide the single real Conversions object used by the pinned test base.
namespace brave_ads {
struct FixtureHandler {
  std::unique_ptr<Conversions> conversions;
  Conversions& GetConversionsForTesting() {
    if (!conversions) conversions = std::make_unique<Conversions>();
    return *conversions;
  }
};
FixtureHandler& GetAdHandler() {
  static FixtureHandler instance;
  return instance;
}
void test::StartConversions() { GetAdHandler().GetConversionsForTesting(); }
void test::ResetConversions() {
  // Bound callbacks may point at this fixture or its local TestFuture objects.
  // Cancel outstanding work before destroying the handler and the tab manager.
  base::test::tasks.clear();
  GetAdHandler().conversions.reset();
  database::campaigns.clear();
  database::events.clear();
  base::Time::current_day = 100;
}
}  // namespace brave_ads
