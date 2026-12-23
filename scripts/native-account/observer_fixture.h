namespace brave_account {
// The upstream test requests nonempty fixture markers for its in-memory
// dictionary. These have no authentication or encryption behavior.
inline constexpr char kEmailAddress[] = "observer@example.invalid";
inline std::string EncryptedAuthenticationToken() { return "fixture-a"; }
inline std::string EncryptedVerificationToken() { return "fixture-v"; }

template<class TestCase>
class BraveAccountServiceTest : public testing::TestWithParam<const TestCase*> {
 public:
  static constexpr auto kNameGenerator = [](const auto& info) {
    return CHECK_DEREF(info.param).test_name;
  };
 protected:
  PrefService pref_service_;
  os_crypt_async::OSCryptAsync readiness_;
  std::unique_ptr<BraveAccountService> service_;
  mojo::Remote<mojom::Authentication> authentication_;

  void SetUp() override {
    prefs::RegisterPrefs(&pref_service_);
    service_ = std::make_unique<BraveAccountService>(
        &pref_service_, std::make_shared<network::SharedURLLoaderFactory>(), &readiness_);
    service_->BindInterface(authentication_.BindNewPipeAndPassReceiver());
    ASSERT_FALSE(authentication_.is_bound());
    readiness_.Complete();
    ASSERT_TRUE(authentication_.is_bound());
    ASSERT_EQ(authentication_.pipe->bindings, 1u);
  }

  void RunTestCase() {
    const auto& test_case = CHECK_DEREF(this->GetParam());
    TestCase::Run(test_case, pref_service_, authentication_);
    // The observer remains on the service. Also verify that the original
    // receiver stays bound and migrates once per actual variant change.
    EXPECT_TRUE(authentication_.is_bound());
    unsigned changes = test_case.from->is_logged_in() ? 1u : 0u;
    changes += test_case.from->which() != test_case.to->which();
    EXPECT_EQ(authentication_.pipe->bindings, 1u + changes);
  }

  void TearDown() override {
    service_.reset();
    EXPECT_FALSE(authentication_.is_bound());
    EXPECT_TRUE(pref_service_.callbacks.empty());
  }
};
}  // namespace brave_account
