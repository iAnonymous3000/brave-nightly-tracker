"""Ten recipient rejections with inert public fixtures."""

BASE = "components/brave_wallet/"
TEST = BASE + "browser/zcash/zcash_tx_manager_unittest.cc"
SUITE = "TxServiceZCashUnitTest"
NAMES = (
    "RejectMalformedTransparentRecipient",
    "RejectMalformedUnifiedRecipient",
    "RejectUnifiedRecipientOnWrongNetwork",
    "RejectInvalidOrchardReceiver",
    "RejectUnifiedRecipientWithoutOrchard",
    "RejectNonCanonicalUnifiedReceiverOrder",
    "RejectUnsupportedUnifiedReceiverType",
    "RejectModifiedUnifiedRecipients",
    "RestrictedTransparentRecipient",
    "RestrictedUnifiedRecipientTransparentPart",
)
EXPECTED = {SUITE + "." + name: TEST for name in NAMES}
LIMITATIONS = (
    "Early rejection in TxService and the manager with isolated release classification. The synthetic fixture "
    "tracks attempted dispatch and preserves error resource identity. No wallet, real "
    "account, transaction storage, network or downstream creation was exercised."
)


def function(source, signature):
    if source.count(signature) != 1:
        raise ValueError(f"Unexpected recipient source boundary: {signature}")
    start = source.index(signature)
    return source[start:source.index("\n}", start) + 2]


def located(source, path, text):
    line = source.count("\n", 0, source.index(text)) + 1
    return f'#line {line} "{path}"\n{text}\n#line 1 "recipient-fixture.cc"'


def assemble(files):
    def release(path, signature):
        path = BASE + path
        return located(files[path], path, function(files[path], signature))

    if len(EXPECTED) != 10 or len(NAMES) != len(EXPECTED):
        raise ValueError("Unexpected recipient inventory")
    test = files[TEST]
    # The test helper and complete selected TEST_F bodies come from the pinned
    # file. Omit wallet creation and every case that needs a working service.
    start = test.index("  void ExpectRejectedRecipient(")
    helper = test[start:test.index("\n};", start)]
    parts = [
        '#line 1 "recipient-fixture.cc"',
        '#include "recipient.h"',
        "namespace brave_wallet {",
        release("common/common_utils.cc", "bool IsZCashTestnetKeyring("),
        release("browser/brave_wallet_utils.cc", "std::string WalletInternalErrorMessage()"),
        release("browser/tx_service.cc", "int GetZCashAddressErrorMessageId("),
        release("browser/tx_service.cc", "void TxService::AddUnapprovedZCashTransaction("),
        "namespace recipient_checks {",
        release("common/common_utils.cc", "bool IsZCashKeyring("),
        release("common/common_utils.cc", "bool IsZCashAccount("),
        release("common/common_utils.cc", "bool IsZCashEnabled()"),
        release("common/common_utils.cc", "bool IsZCashShieldedTransactionsEnabled()"),
        release("common/common_utils.cc", "bool IsZCashIronwoodEnabled()"),
        release("common/zcash_utils.cc", "bool OutputZCashTransparentAddressSupported("),
        '#pragma push_macro("NOTREACHED")', "#undef NOTREACHED", "#define NOTREACHED() UnexpectedTokenType{}",
        release("browser/zcash/zcash_wallet_service.cc", "bool IsShieldedToken("),
        '#pragma pop_macro("NOTREACHED")',
        release("browser/zcash/zcash_wallet_service.cc",
                "base::expected<mojom::ZCashTxType, mojom::ZCashAddressError>\n"
                "ZCashWalletService::GetTransactionType(const mojom::AccountIdPtr&"),
        release("browser/zcash/zcash_tx_manager.cc", "void ZCashTxManager::AddUnapprovedZCashTransaction("),
        "}",
        "namespace {",
        test[test.index("constexpr char kUnifiedAddress[]"):test.index("constexpr char kFakeChainHeightError[]")],
        function(test, "std::string InvalidUnifiedAddressError()"),
        "class TxServiceZCashUnitTest : public testing::Test { protected:",
        "GuardJournal url_loader_factory_;",
        "mojom::AccountIdPtr account_id_;",
        "TxService service_{url_loader_factory_};",
        "TxService* tx_service_ = &service_;",
        "recipient_checks::ZCashWalletService type_checker_;",
        "recipient_checks::ZCashWalletService* zcash_wallet_service_ = &type_checker_;",
        "void TearDown() override {",
        "  const std::string_view test_name = testing::UnitTest::GetInstance()->current_test_info()->name();",
        '  EXPECT_EQ(url_loader_factory_.manager_calls, test_name == "RejectMalformedTransparentRecipient" ? 2u : 0u);',
        "  EXPECT_TRUE(url_loader_factory_.forwarded.empty());",
        "}",
        located(test, TEST, helper), "};",
    ]
    for name in NAMES:
        body = function(test, f"TEST_F({SUITE}, {name})")
        parts.append(located(test, TEST, body))
    parts.append("} }")
    return "\n".join(parts)
