"""Original rejection tests for the two transparent output guards."""

ROOT = "components/brave_wallet/"
SERVICE = ROOT + "browser/zcash/zcash_wallet_service.cc"
TEST = ROOT + "browser/zcash/zcash_wallet_service_unittest.cc"
SUITE = "ZCashWalletServiceUnitTest"
METHODS = ("CreateOrchardToTransparentTransaction", "CreateIronwoodToTransparentTransaction")
EXPECTED = {SUITE + "." + method + "_RejectsUnifiedAddress": TEST for method in METHODS}
LIMITATIONS = (
    "Two service cases exercise immediate transparent-output rejection with fixture feature "
    "settings and a synchronous callback. Task creation is prohibited."
)


def extract(files, path, marker, stop="\n}"):
    text = files[path]
    if text.count(marker) != 1:
        raise ValueError("Ambiguous service declaration")
    index = text.index(marker)
    first = text[:index].count("\n") + 1
    body = text[index:text.index(stop, index) + len(stop)]
    return f'#line {first} "{path}"\n{body}\n#line 1 "service-fixture.cc"'


def assemble(files):
    common = ROOT + "common/common_utils.cc"
    return "\n".join([
        '#include "service.h"',
        "namespace brave_wallet::service_checks {",
        *(extract(files, common, "bool " + method + "() {") for method in (
            "IsZCashEnabled", "IsZCashShieldedTransactionsEnabled", "IsZCashIronwoodEnabled")),
        extract(files, ROOT + "common/zcash_utils.cc", "bool OutputZCashTransparentAddressSupported("),
        *(extract(files, SERVICE, "void ZCashWalletService::" + method + "(") for method in METHODS),
        extract(files, TEST, "std::optional<std::string> MakeUnifiedAddressWithSapling("),
        "class ZCashWalletServiceUnitTest : public testing::Test {",
        "  base::test::ScopedFeatureList feature_list_;",
        "  ZCashWalletService service_;",
        " protected:",
        "  ZCashWalletService* zcash_wallet_service_ = &service_;",
        "  mojom::AccountIdPtr account_id() const { return {}; }",
        extract(files, TEST, "  ZCashWalletServiceUnitTest() {", "\n  }"),
        "};",
        *(extract(files, TEST, "TEST_F(" + SUITE + ",\n       " + method + "_RejectsUnifiedAddress)")
          for method in METHODS),
        "}  // namespace brave_wallet::service_checks",
    ])
