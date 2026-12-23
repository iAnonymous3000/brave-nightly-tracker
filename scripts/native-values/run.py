"""Offline GoogleTests for Wallet metadata and permission-response conversion."""

import hashlib
import json
import math
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
COMMON = "components/brave_wallet/common/"
TEST = COMMON + "value_conversion_utils_unittest.cc"
LIMITATIONS = (
    "Release conversion logic and original GoogleTests with stand-ins for Chromium values, "
    "Mojo structures, ASCII URLs, small chain identifiers, the clock and UUID generator. "
    "No wallet, browser, permissions service or RPC calls. The oversized endpoint-index "
    "test covers -1 and 100, not an index equal to the number of endpoints."
)


def load_sources(root):
    sources = {}
    for path, expected in json.loads((HERE / "pins.json").read_text()).items():
        raw = (root / path).read_bytes()
        if hashlib.sha256(raw).hexdigest() != expected:
            raise ValueError(f"Unreviewed source bytes in {path}")
        sources[path] = raw.decode("utf-8")
    return sources


def section(text, start, stop=None):
    pos = text.index(start)
    return text[pos:text.index(stop, pos) if stop else len(text)]


def function(text, start):
    return section(text, start, "\n}") + "\n}"


def enum_types(schema):
    """Retain all wire values, including gaps. No generated IPC bindings."""
    yield "namespace brave_wallet::mojom {"
    for name in ("CoinType", "KeyringId", "SPLTokenProgram", "ZCashTokenType"):
        body = section(schema, f"enum {name} {{", "\n};")
        yield "enum class" + body[4:] + "\n};"
        ids = re.findall(r"^  (\w+) = \d+,", body, re.M)
        if not ids:
            raise ValueError(f"Missing enum {name}")
        yield f"bool IsKnownEnumValue({name} value) {{ return " + " || ".join(
            f"value == {name}::{key}" for key in ids) + "; }"
    for key, value in re.findall(r'^const string (k\w+(?:Mainnet|Testnet|AssetHub)) = ("[\w]+");', schema, re.M):
        yield f"constexpr char {key}[] = {value};"
    yield "}"


def assemble(sources):
    def common(name):
        return sources[COMMON + name]

    common_utils = common("common_utils.cc")
    fixture = common("test_utils.h")
    test = sources[TEST]
    # Compile all nine tests without changing their assertions or bodies.
    names = re.findall(r"^TEST\(ValueConversionUtilsUnitTest,\s*(\w+)\)", test, re.M)
    if len(names) != 9 or len(set(names)) != 9:
        raise ValueError("Unexpected Wallet test inventory")
    tests = section(test, "using ::testing::ElementsAreArray;")
    first = test[:test.index(tests)].count("\n") + 1
    parts = [
        *enum_types(common("brave_wallet.mojom") + common("mojom/brave_wallet_common.mojom")),
        '#include "adapters.h"',
        section(sources["net/base/url_util.cc"], "namespace net {"),
        "namespace brave_wallet {",
        section(common("value_conversion_utils.h"), "int GetFirstValidChainURLIndex(", ";") + ";",
        function(common_utils, "std::vector<mojom::KeyringId> GetSupportedKeyringsForKnownNetwork("),
        function(common_utils, "bool IsHTTPSOrLocalhostURL("),
        function(common("solana_utils.cc"), "bool IsSPLToken("),
        section(fixture, "inline constexpr mojom::CoinType kAllCoins[]", "inline constexpr mojom::KeyringId"),
        function(fixture, "template <size_t N>\nconstexpr bool AllCoinsTested()"),
        section(fixture, "mojom::NetworkInfo GetTestNetworkInfo1(", "mojom::NetworkInfo GetTestNetworkInfo2("),
        section(common("test_utils.cc"), "mojom::KeyringId GetTestKeyringIdForCoin(",
                "mojom::NetworkInfo GetTestNetworkInfo2("),
        "}",
        section(common("value_conversion_utils.cc"), "namespace {", "bool ReadUint32StringTo("),
        "}",
        f'#line {first} "{TEST}"', tests, '#include "probe.cc"',
    ]
    return "\n".join(parts), {"ValueConversionUtilsUnitTest." + name for name in names}


def parse_results(xml, expected, exit_code):
    root = ET.parse(xml).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(expected):
        raise ValueError("GoogleTest inventory mismatch")
    seen = set()
    results = []
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        if name in seen or name not in expected or case.get("file") != TEST:
            raise ValueError(f"Unexpected case {name}")
        seen.add(name)
        passed = case.get("status") == "run" and case.get("result") == "completed" and not len(case)
        results.append({"path": TEST, "name": name, "status": "passed" if passed else "failed"})
    if seen != expected:
        raise ValueError("Missing GoogleTests")
    clean = (exit_code == 0 and all(root.get(k) == "0" for k in ("failures", "errors", "disabled"))
             and all(case["status"] == "passed" for case in results))
    probe = {key: int(root.attrib[key]) for key in ("endpointCount", "requestedIndex", "parsedIndex")}
    if probe["endpointCount"] != 7 or probe["requestedIndex"] != probe["endpointCount"]:
        raise ValueError("Unexpected endpoint probe input")
    micros = int(root.attrib["inputMicros"])
    millis = float(root.attrib["outputMillis"])
    if micros != 1700000000123750 or not math.isfinite(millis):
        raise ValueError("Unexpected permission date observation")
    return {
        "status": "passed" if clean else "failed",
        "permissionDateProbe": {
            "path": COMMON + "value_conversion_utils.cc", "function": "PermissionRequestResponseToValue",
            "inputMicros": micros, "outputMillis": millis, "wholeMillis": millis == micros // 1000,
        }, "results": results,
        "endpointProbe": {
            "path": COMMON + "value_conversion_utils.cc", "function": "ValueToNetworkInfo", **probe,
            "inRange": 0 <= probe["parsedIndex"] < probe["endpointCount"],
        },
        "limitations": LIMITATIONS,
    }


def run(root):
    code, expected = assemble(load_sources(root))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "cases.cc", "-o", "cases",
                        "-lgmock", "-lgtest", "-pthread"],
                       cwd=work, env=env, timeout=120, check=True)
        proc = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                              cwd=work, env=env, timeout=30)
        return parse_results(work / "cases.xml", expected, proc.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    result = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        result = run(source)
    finally:
        (output / "values-results.json").write_text(json.dumps(result, indent=2) + "\n")
    if result["status"] != "passed":
        sys.exit(1)
