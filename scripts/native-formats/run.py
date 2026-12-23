"""Run only reviewed address-format GoogleTests, offline on inert test vectors."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET


HERE = Path(__file__).resolve().parent
COMMON = "components/brave_wallet/common/"
BROWSER = "components/brave_wallet/browser/"
ZCASH = COMMON + "zcash_utils_unittest.cc"
REGISTRY = BROWSER + "blockchain_registry_unittest.cc"
DAPP = BROWSER + "polkadot/polkadot_dapp_utils_unittest.cc"
BASE58 = "bitcoin/src/base58.cpp"
EXPECTED = {
    "ZCashUtilsUnitTest.RejectInvalidSaplingReceivers": ZCASH,
    "ZCashUtilsUnitTest.GetTransparentReceiverAddress": ZCASH,
    "BlockchainRegistryUnitTest.IsRestrictedSubstratePublicKey": REGISTRY,
    "PolkadotDappUtilsUnitTest.HumanCallIsRestricted_Ss58Recipient": DAPP,
    "PolkadotDappUtilsUnitTest.HumanCallIsRestricted_XcmJunctions": DAPP,
    "PolkadotDappUtilsUnitTest.HumanCallIsRestricted_Unreadable": DAPP,
}
LIMITATIONS = (
    "Original GoogleTest bodies and release format functions with public examples, "
    "an in-memory registry, JSON and span adapters, and OpenSSL address checksums. "
    "No wallet setup, private keys, signing, Rust Orchard, RPC or browser execution."
)


def load_sources(root, manifest="pins.json"):
    sources = {}
    for path, digest in json.loads((HERE / manifest).read_text()).items():
        data = (root / path).read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("Unreviewed release input: " + path)
        sources[path] = data.decode("utf-8")
    return sources


def section(text, start, stop=None):
    first = text.index(start)
    return text[first:text.index(stop, first) if stop else None]


def function(text, signature):
    # A raw string inside the XCM test includes a line beginning with '}'.
    return section(text, signature, "\n}\n") + "\n}"


def test_bodies(files, expected=EXPECTED):
    for name, path in expected.items():
        suite, case = name.split(".")
        macro = "TEST_F" if path == DAPP else "TEST"
        marker = f"{macro}({suite}, {case})"
        text = files[path]
        if text.count(marker) != 1:
            raise ValueError("Unexpected test inventory")
        line = text[:text.index(marker)].count("\n") + 1
        yield f'#line {line} "{path}"'
        yield function(text, marker)


def prelude(files):
    # The external adapter is the Base58 implementation referenced by Brave DEPS.
    if "bitcoin/bitcoin.git@8105bce5b384c72cf08b25b7c5343622754e7337" not in files["DEPS"]:
        raise ValueError("Unexpected Bitcoin Core dependency")
    registry = files[BROWSER + "blockchain_registry.cc"]
    registry_header = files[BROWSER + "blockchain_registry.h"]
    dapp = files[BROWSER + "polkadot/polkadot_dapp_utils.cc"]
    zcash_header = files[COMMON + "zcash_utils.h"]
    hex_utils = files[COMMON + "hex_utils.cc"]
    parts = [
        '#include "adapters.h"',
        section(files[BASE58], "static const char* pszBase58"),
        section(files[COMMON + "encoding_utils.h"], "namespace brave_wallet {", "#endif"),
        "namespace brave_wallet {",
        function(files[COMMON + "hash_utils.cc"], "SHA256HashArray DoubleSHA256Hash("),
        function(hex_utils, "bool IsValidHexString("),
        section(hex_utils, "bool PrefixedHexStringToBytes(", "bool PrefixedHexStringToFixed("),
        "}",
        section(files[COMMON + "encoding_utils.cc"], "namespace brave_wallet {"),
        "namespace brave_wallet {",
        # Keep only the registry members read or written by these fixtures.
        "class BlockchainRegistry { public:",
        "static BlockchainRegistry* GetInstance() { static BlockchainRegistry memory; return &memory; }",
        section(registry_header, "void UpdateRestrictedAddressesList(", "void UpdatePolkadotRpcUrls("),
        section(registry_header, "bool IsRestrictedAddress(", "void ParseLists("),
        section(registry_header, "class ScopedRestrictedAddressesForTesting", "class ScopedPolkadotRpcUrlsForTesting"),
        "private:",
        section(registry_header, "base::flat_set<std::string> restricted_addresses_;", "PolkadotRpcUrlsMap polkadot_rpc_urls_;"),
        "};",
        function(registry, "void BlockchainRegistry::UpdateRestrictedAddressesList("),
        function(registry, "bool BlockchainRegistry::IsRestrictedAddress("),
        function(registry, "bool BlockchainRegistry::IsRestrictedSubstratePublicKey("),
        section(registry, "BlockchainRegistry::ScopedRestrictedAddressesForTesting::",
                "BlockchainRegistry::ScopedPolkadotRpcUrlsForTesting::"),
        "namespace {",
        section(dapp, "bool IsRestrictedHumanValue(", "}  // namespace"),
        "}",
        function(dapp, "bool PolkadotHumanCallIsRestricted("),
        "namespace mojom {",
        section(files[COMMON + "brave_wallet.mojom"], "enum ZCashAddressError {", "\n};").replace(
            "enum ZCashAddressError", "enum class ZCashAddressError") + "\n};",
        "}",
        section(zcash_header, "enum ZCashAddrType", "\n};") + "\n};",
        section(zcash_header, "using ParsedAddress =", "struct OrchardOutput"),
    ]
    return parts


def assemble(files):
    zcash = files[COMMON + "zcash_utils.cc"]
    parts = [
        *prelude(files),
        section(zcash, "constexpr size_t kPubKeyHashSize =", "// Canonical CompactSize"),
        section(zcash, "DecodedZCashTransparentAddress::DecodedZCashTransparentAddress()", "base::DictValue OrchardOutput"),
        function(zcash, "bool ValidateSaplingReceiver("),
        function(zcash, "std::vector<uint8_t> GetNetworkPrefix("),
        function(zcash, "std::optional<std::string> PubkeyHashToTransparentAddress("),
        function(zcash, "std::optional<DecodedZCashTransparentAddress> DecodeZCashTransparentAddress("),
        function(zcash, "base::expected<std::string, mojom::ZCashAddressError>\nGetTransparentReceiverAddress("),
        section(files[ZCASH], "struct ShieldedReceiverVector {", "// Re-encodings"),
        *test_bodies(files),
        "}",
    ]
    return "\n".join(parts)


def parse_results(xml, exit_code, expected=EXPECTED, limitations=LIMITATIONS):
    root = ET.parse(xml).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(expected):
        raise ValueError("Unexpected GoogleTest count")
    results, seen = [], set()
    clean = exit_code == 0 and all(root.get(k) == "0" for k in ("failures", "errors", "disabled"))
    for group in root.findall("./testsuite"):
        cases = group.findall("./testcase")
        if not cases or len(cases) != int(group.attrib["tests"]):
            raise ValueError("Unexpected GoogleTest group count")
        clean = clean and all(group.get(k) == "0" for k in ("failures", "errors", "disabled", "skipped"))
        for case in cases:
            name = case.attrib["classname"] + "." + case.attrib["name"]
            if (name in seen or name not in expected or case.get("file") != expected[name]
                    or case.get("classname") != group.get("name")):
                raise ValueError("Unexpected or duplicate GoogleTest")
            seen.add(name)
            passed = case.get("status") == "run" and case.get("result") == "completed" and not len(case)
            results.append({"path": expected[name], "name": name, "status": "passed" if passed else "failed"})
    if seen != expected.keys():
        raise ValueError("Missing GoogleTest")
    clean = clean and all(case["status"] == "passed" for case in results)
    return {"status": "passed" if clean else "failed", "results": results, "limitations": limitations}


def run(root):
    code = assemble(load_sources(root))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "cases.cc", "-o", "cases",
                        "-lgtest_main", "-lgtest", "-lcrypto", "-pthread"],
                       cwd=work, env=env, timeout=120, check=True)
        proc = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                              cwd=work, env=env, timeout=30)
        return parse_results(work / "cases.xml", proc.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    result = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        result = run(source)
    finally:
        (output / "formats-results.json").write_text(json.dumps(result, indent=2) + "\n")
    if result["status"] != "passed":
        sys.exit(1)
