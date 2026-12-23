// These probes are separate from the upstream test inventory.
TEST(PanelProbe, Occlusion) {
  WalletPanelHandler handler;
  brave_wallet::mojom::PanelHandlerObserver first, second;
  handler.AddObserver(&first);
  handler.OnOccludedChanged(true);
  handler.OnOccludedChanged(false);
  WalletPanelUI panel{true};
  handler.webui_controller_ = &panel;
  handler.AddObserver(&second);
  handler.OnOccludedChanged(true);
  handler.OnOccludedChanged(false);
  EXPECT_EQ(first.changes, (std::vector<bool>{false, true, false, true, false}));
  EXPECT_EQ(second.changes, (std::vector<bool>{true, true, false}));
}

TEST(PanelProbe, PendingPermission) {
  WalletPanelHandler handler;
  int delivered = 0;
  auto empty = [&](auto result) { ++delivered; EXPECT_FALSE(result); };
  handler.GetPendingPermissionRequest({empty});
  Tab tab;
  handler.tab = &tab;
  handler.GetPendingPermissionRequest({empty});
  tab.wallet.service.accounts = {{"first", 1}, {"second", 2}};
  permissions::Request unrelated{0, {"first"}}, absent{1, {"unknown"}},
      wrong_coin{2, {"first"}}, first{1, {"FIRST"}}, second{2, {"second"}};
  tab.requests.items = {&unrelated, &absent, &wrong_coin};
  handler.GetPendingPermissionRequest({empty});
  tab.requests.items.insert(tab.requests.items.end(), {&first, &second});
  handler.GetPendingPermissionRequest({[&](auto result) {
    ++delivered;
    ASSERT_TRUE(result);
    EXPECT_EQ(result->origin.label, "site.invalid");
    ASSERT_EQ(result->accounts.size(), 2u);
    EXPECT_EQ(result->accounts[0].unique_key, "first");
    EXPECT_EQ(result->accounts[1].unique_key, "second");
  }});
  EXPECT_EQ(delivered, 4);
}

TEST(PanelProbe, TipForwarding) {
  WalletPanelHandler handler;
  int delivered = 0;
  for (bool has_fee : {false, true}) {
    auto tip = std::make_unique<brave_wallet::mojom::uint128>();
    tip->high = 2; tip->low = 17;
    std::optional<uint64_t> fee;
    if (has_fee) fee = 31;
    handler.OnPolkadotFeeEstimated("fixture", std::move(tip), {[&](auto details) {
      ++delivered;
      ASSERT_TRUE(details);
      ASSERT_TRUE(details->tip);
      EXPECT_EQ(details->as_human, "fixture");
      EXPECT_EQ(details->tip->high, 2u);
      EXPECT_EQ(details->tip->low, 17u);
      EXPECT_EQ(details->fee, fee);
    }}, fee);
  }
  EXPECT_EQ(delivered, 2);
}

TEST(PanelProbe, AssetField) {
  for (auto value : {Field::Null, Field::Zero, Field::Text, Field::Other}) {
    Payload data{Field{value}};
    bool rejected = false;
    CheckAsset(&data, Rejection{rejected});
    EXPECT_EQ(rejected, value != Field::Null);
  }
  Payload missing{};
  bool rejected = false;
  CheckAsset(&missing, Rejection{rejected});
  EXPECT_FALSE(rejected);
}
