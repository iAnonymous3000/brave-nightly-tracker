"""Isolated Zcash receiver interoperability checks on the release's public vectors."""

import json
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
shared = runpy.run_path(str(HERE / "run.py"))
section, function = shared["section"], shared["function"]
COMMON, ZCASH = shared["COMMON"], shared["ZCASH"]

EXPECTED = {
    "ZCashUtilsUnitTest." + name: ZCASH for name in (
        "ValidateShieldedReceivers", "RejectInvalidOrchardReceivers", "RejectMalformedOrchardUnifiedAddress",
        "RejectIncorrectUnifiedReceiverSizes", "RejectBothTransparentUnifiedReceivers",
        "RejectOutOfOrderUnifiedReceivers", "RejectDuplicateUnifiedReceivers",
        "RejectMisorderedUnifiedReceiverPermutations", "UnifiedRecipientAddressCase", "SaplingReceiverValidation",
        "UnifiedAddressWithUnsupportedReceiverType", "RejectNonCanonicalUnsupportedUnifiedReceivers",
        "ModifiedUnifiedAddresses", "ValidateTransparentRecipientWithP2shReceiver",
    )
}
LIMITATIONS = (
    "Original tests on public address vectors with isolated release utility logic, "
    "a Rust codec bridge, in-memory fixture adapters and no wallet, signing or RPC."
)


def rust_source(files):
    source = files[COMMON + "lib.rs"]
    # Exclude the identically named declarations inside the CXX bridge.
    return "\n".join(function(source, "\n" + signature).strip() for signature in (
        "fn validate_orchard_receiver(bytes: &[u8]) -> bool {",
        "pub struct Bech32Decoded {",
        "fn decode_bech32(input: &str) -> Box<Bech32DecodeResult> {",
    )) + "\n"


def assemble(files):
    h = files[COMMON + "zcash_utils.h"]
    z = files[COMMON + "zcash_utils.cc"]
    parts = [
        *shared["prelude"](files), "}",
        '#include "address.h"',
        section(files[COMMON + "btc_like_serializer_stream.h"], "namespace brave_wallet {", "#endif"),
        section(files[COMMON + "btc_like_serializer_stream.cc"], "namespace brave_wallet {"),
        section(files[COMMON + "f4_jumble.cc"], "namespace brave_wallet {"),
        "namespace brave_wallet {",
        section(h, "inline constexpr size_t kOrchardRawBytesSize", "inline constexpr size_t kOrchardFullViewKeySize"),
        section(h, "using OrchardAddrRawPart =", "using OrchardRho ="),
        section(h, "bool ValidateOrchardReceiver(", "base::expected<void, mojom::ZCashAddressError>"),
        section(z, "namespace {", "base::DictValue OrchardNote::ToValue()"),
        section(z, "DecodedZCashTransparentAddress::DecodedZCashTransparentAddress()", "base::DictValue OrchardOutput"),
        function(z, "bool IsUnifiedAddress("),
        function(z, "std::optional<std::string> PubkeyHashToTransparentAddress("),
        function(z, "std::optional<DecodedZCashTransparentAddress> DecodeZCashTransparentAddress("),
        section(z, "base::expected<std::vector<ParsedAddress>, mojom::ZCashAddressError>\nParseZCashUnifiedAddress(",
                "std::optional<std::string> ExtractOrchardPart("),
        section(z, "std::optional<std::string> GetMergedUnifiedAddress(", "std::optional<OrchardMemo> ToOrchardMemo("),
        section(z, "base::expected<void, mojom::ZCashAddressError>\nValidateTransparentRecipientAddress(",
                "// static\nstd::optional<OrchardNote>"),
        section(files[ZCASH], "namespace {", "TEST(ZCashUtilsUnitTest, ValidateShieldedReceivers)"),
        *shared["test_bodies"](files, EXPECTED),
        "}",
    ]
    return "\n".join(parts)


def prepare_rust(work, vendor, files):
    metadata = files["third_party/rust/orchard/v0_15/README.chromium"]
    revision = json.loads((vendor / "orchard-0.15.0/.cargo_vcs_info.json").read_text())["git"]["sha1"]
    if f"Revision: {revision}" not in metadata.splitlines() or "Version: 0.15.0" not in metadata.splitlines():
        raise ValueError("Unexpected Orchard release")
    for name in ("Cargo.toml", "Cargo.lock", "src/lib.rs"):
        (work / name).parent.mkdir(exist_ok=True)
        shutil.copyfile(HERE / name, work / name)
    (work / "src/brave.rs").write_text(rust_source(files))
    config = work / ".cargo"
    config.mkdir()
    (config / "config.toml").write_text(
        '[source.crates-io]\nreplace-with = "local"\n[source.local]\ndirectory = '
        + json.dumps(str(vendor.resolve(strict=True))) + "\n")


def select_sources(root):
    files = {}
    for manifest in ("pins.json", "address-pins.json", "recipient-pins.json", "service-pins.json"):
        files.update(shared["load_sources"](root, manifest))
    expected = EXPECTED.copy()
    limitations = [LIMITATIONS]
    code = [assemble(files)]
    for suite in ("recipient", "service"):
        part = runpy.run_path(str(HERE / (suite + ".py")))
        if expected.keys() & part["EXPECTED"].keys():
            raise ValueError("Duplicate address case")
        expected.update(part["EXPECTED"])
        limitations.append(part["LIMITATIONS"])
        code.append(part["assemble"](files))
    return files, expected, " ".join(limitations), "\n".join(code)


def run(root):
    files, expected, limitations, code = select_sources(root)
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "address.cc").write_text(code)
        prepare_rust(work, root / "vendor", files)
        env = {"PATH": "/rust/bin:/usr/bin:/bin", "HOME": directory, "TMPDIR": directory,
               # The isolated root deliberately omits /etc/alternatives/cc.
               "CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER": "/usr/bin/gcc-13",
               "LANG": "C", "CARGO_HOME": str(work / "cargo-home")}
        subprocess.run(["/rust/bin/cargo", "build", "--frozen", "--offline", "--jobs", "2"],
                       cwd=work, env=env, timeout=160, check=True)
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "address.cc", "-o", "cases",
                        "target/debug/libaddress_fixture.a", "-lgtest_main", "-lgtest", "-lcrypto",
                        "-pthread", "-ldl", "-lm"],
                       cwd=work, env=env, timeout=90, check=True)
        proc = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                              cwd=work, env=env, timeout=30)
        return shared["parse_results"](work / "cases.xml", proc.returncode, expected, limitations)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    result = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        result = run(source)
    finally:
        (output / "address-results.json").write_text(json.dumps(result, indent=2) + "\n")
    if result["status"] != "passed":
        sys.exit(1)
