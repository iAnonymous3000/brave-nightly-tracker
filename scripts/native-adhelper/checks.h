// These are tracker probes, not upstream browser tests.
#pragma once
namespace brave_ads {
namespace {
const GURL checkout("https://shop.invalid/checkout");
constexpr int kAddress = 11, kCard = 12;

struct Scenario {
  AdsService service;
  AdsTabHelper helper;
  autofill::AutofillManager& manager = helper.page.driver.manager;
  Scenario() {
    helper.ads_service_ = &service;
    helper.session_id_ = {7};
    manager.form.fields[kAddress].groups = {autofill::FieldTypeGroup::kAddress};
    manager.form.fields[kCard].groups = {autofill::FieldTypeGroup::kCreditCard};
  }
  void Navigate(GURL url, int status = 200, bool restored = false, bool committed = true) {
    content::NavigationHandle nav{url, {status}, committed, restored, !restored};
    helper.DidStartNavigation(&nav);
    helper.DidFinishNavigation(&nav);
    if (committed) helper.DocumentOnLoadCompletedInPrimaryMainFrame();
  }
  void Patterns(size_t index, bool id, bool value = false) {
    auto& request = service.requests.at(index);
    auto patterns = std::make_unique<mojom::OrderExtractionPatternsInfo>();
    patterns->should_extract_id = id;
    patterns->should_extract_value = value;
    if (id) patterns->id_extraction_campaign_ids = {"fixture-a"};
    if (value) patterns->value_extraction_campaign_ids = {"fixture-b"};
    CHECK(request.reply);
    std::exchange(request.reply, {})(std::move(patterns));
  }
  void Complete(mojom::ExtractedOrderInfo record = {}) {
    CHECK(helper.page.reply);
    std::exchange(helper.page.reply, {})(std::make_unique<mojom::ExtractedOrderInfo>(std::move(record)));
  }
};

TEST(AdHelperProbe, FocusRequest) {
  for (bool restored : {false, true}) {
    Scenario s;
    s.Navigate(checkout, 200, restored);
    ASSERT_TRUE(s.manager.listener);
    ASSERT_EQ(s.service.requests.size(), 1u);
    s.Patterns(0, false);
    EXPECT_EQ(s.helper.page.fetches, 0u);
    s.manager.Focus(999);  // No cached field.
    s.manager.Focus(kAddress);
    EXPECT_EQ(s.service.requests.size(), 1u);
    s.manager.Focus(kCard);
    ASSERT_EQ(s.service.requests.size(), 2u);
    EXPECT_EQ(s.service.requests.back().url, checkout);
    EXPECT_EQ(s.service.requests.back().tab, 7);
    EXPECT_EQ(s.service.requests.back().language, "fr");
    s.manager.Focus(kCard);
    EXPECT_EQ(s.service.requests.size(), 2u);
    s.Patterns(1, true);
    ASSERT_EQ(s.helper.page.fetches, 1u);
    s.Complete({.id = "fixture-order"});
    ASSERT_EQ(s.service.resolutions.size(), 1u);
    EXPECT_EQ(s.service.resolutions.front().id, "fixture-order");
    EXPECT_FALSE(s.service.resolutions.front().wants_value);
    using State = autofill::AutofillManager::LifecycleState;
    s.manager.listener->OnAutofillManagerStateChanged(s.manager, State::kActive, State::kPendingReset);
    EXPECT_FALSE(s.manager.listener);
  }
  Scenario blocked;
  blocked.Navigate(GURL("http://shop.invalid/checkout"));
  blocked.manager.Focus(kCard);
  blocked.Navigate(checkout, 500);
  blocked.manager.Focus(kCard);
  EXPECT_TRUE(blocked.service.requests.empty());
  EXPECT_EQ(blocked.helper.page.fetches, 0u);
}

TEST(AdHelperProbe, FocusRetryBudget) {
  Scenario s;
  s.Navigate(checkout);
  auto& timer = s.helper.order_fetch_retry_timer_;
  for (size_t index = 0; index < 7; ++index) {
    ASSERT_EQ(s.service.requests.size(), index + 1);
    s.Patterns(index, true);
    s.Complete();
    if (index < 6) {
      ASSERT_TRUE(s.helper.IsOrderFetchRetryTimerRunningForTesting());
      EXPECT_EQ(timer.delay.count(), 50 << index);
      ASSERT_TRUE(timer.Fire());
    }
  }
  ASSERT_EQ(s.service.resolutions.size(), 1u);
  EXPECT_FALSE(s.service.resolutions.front().id);
  EXPECT_FALSE(timer.Fire());
  s.manager.Focus(kCard);
  ASSERT_EQ(s.service.requests.size(), 8u);
  s.Patterns(7, true, true);
  s.Complete({.id = "fixture-order"});
  ASSERT_TRUE(s.helper.IsOrderFetchRetryTimerRunningForTesting());
  EXPECT_EQ(timer.delay.count(), 50);
  ASSERT_TRUE(timer.Fire());
  ASSERT_EQ(s.service.requests.size(), 9u);
  s.Patterns(8, true, true);
  s.Complete({.value = "4.98", .currency = "EUR"});
  ASSERT_EQ(s.service.resolutions.size(), 2u);
  const auto& result = s.service.resolutions.back();
  EXPECT_EQ(result.id, "fixture-order");
  EXPECT_EQ(result.value, "4.98");
  EXPECT_EQ(result.currency, "EUR");
  EXPECT_EQ(result.ids, std::vector<std::string>{"fixture-a"});
  EXPECT_EQ(result.values, std::vector<std::string>{"fixture-b"});
  EXPECT_FALSE(timer.Fire());
}

TEST(AdHelperProbe, SupersededResponse) {
  Scenario s;
  s.Navigate(checkout);
  s.manager.Focus(kCard);
  ASSERT_EQ(s.service.requests.size(), 2u);
  // Return the first reply after the focus request superseded it.
  s.Patterns(0, true);
  EXPECT_EQ(s.helper.page.fetches, 0u);
  // A new document at the identical URL must also invalidate a pending reply.
  s.Navigate(checkout);
  ASSERT_EQ(s.service.requests.size(), 3u);
  s.Patterns(1, true);
  EXPECT_EQ(s.helper.page.fetches, 0u);
  s.manager.Focus(kCard);
  ASSERT_EQ(s.service.requests.size(), 4u);
  s.Patterns(3, false, true);
  ASSERT_EQ(s.helper.page.fetches, 1u);
  s.Patterns(2, true);
  EXPECT_EQ(s.helper.page.fetches, 1u);
  s.Complete({.value = "2.50", .currency = "USD"});
  ASSERT_EQ(s.service.resolutions.size(), 1u);
  EXPECT_FALSE(s.service.resolutions.front().wants_id);
  EXPECT_TRUE(s.service.resolutions.front().wants_value);
  EXPECT_EQ(s.service.resolutions.front().value, "2.50");
}

TEST(AdHelperProbe, CancelPendingRetry) {
  Scenario s;
  s.Navigate(checkout);
  ASSERT_EQ(s.service.requests.size(), 1u);
  EXPECT_FALSE(s.helper.IsOrderFetchRetryTimerRunningForTesting());
  s.Patterns(0, true);
  ASSERT_EQ(s.helper.page.fetches, 1u);
  s.Complete();
  ASSERT_TRUE(s.helper.IsOrderFetchRetryTimerRunningForTesting());
  const GURL missing("https://shop.invalid/missing");
  // A navigation that never commits cannot clear the old document's timer.
  s.Navigate(missing, 404, false, false);
  ASSERT_TRUE(s.helper.IsOrderFetchRetryTimerRunningForTesting());
  EXPECT_TRUE(s.service.resolutions.empty());
  s.Navigate(missing, 404);
  EXPECT_FALSE(s.helper.IsOrderFetchRetryTimerRunningForTesting());
  EXPECT_FALSE(s.helper.order_fetch_retry_timer_.Fire());
  EXPECT_FALSE(s.manager.listener);
  s.manager.Focus(kCard);
  EXPECT_EQ(s.service.requests.size(), 1u);
  ASSERT_EQ(s.service.resolutions.size(), 1u);
  EXPECT_EQ(s.service.resolutions.front().url, checkout);
  EXPECT_FALSE(s.service.resolutions.front().id);
  EXPECT_EQ(s.service.abandoned, 0);
}
}  // namespace
}  // namespace brave_ads
