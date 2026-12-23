"""One original lookup test and separate release panel behavior checks."""

import hashlib
import json
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
PANEL = "browser/ui/webui/brave_wallet/wallet_panel/wallet_panel_handler.cc"
SERVICE = "components/brave_wallet/browser/keyring_service"
TEST = SERVICE + "_unittest.cc"
METHOD = "KeyringServiceUnitTest.FindAccountByUniqueKey"
PROBES = ("AssetField", "Occlusion", "PendingPermission", "TipForwarding")
LIMITATIONS = ("Only the upstream identifier lookup method counts toward the native inventory. "
               "All four component probes use synthetic labels, request mappings and synchronous callbacks. "
               "No browser, actual accounts, Mojo, RPC, permissions service or signing.")


def load_sources(root):
    sources = {}
    for path, pin in json.loads((HERE / "pins.json").read_text()).items():
        data = (root / path).read_bytes()
        if hashlib.sha256(data).hexdigest() != pin:
            raise ValueError("Changed panel input " + path)
        sources[path] = data.decode()
    return sources


def extract(text, marker):
    if text.count(marker) != 1:
        raise ValueError("Unexpected function boundary: " + marker)
    start = text.index(marker)
    return text[start:text.index("\n}", start)+2]


def assemble(sources):
    code = ['#include "fixture.h"', 'namespace brave_wallet {',
            extract(sources[SERVICE + ".cc"], "mojom::AccountInfoPtr KeyringService::FindAccountByUniqueKey("),
            f'#line 1 "{TEST}"',
            extract(sources[TEST], "TEST_F(KeyringServiceUnitTest, FindAccountByUniqueKey)"), "}"]
    for marker in ("brave_wallet::mojom::AccountIdPtr FindAccountId(",
                   "brave_wallet::mojom::PendingPermissionRequestPtr MakePendingPermissionRequest(",
                   "void WalletPanelHandler::AddObserver(", "void WalletPanelHandler::OnOccludedChanged(",
                   "void WalletPanelHandler::GetPendingPermissionRequest(",
                   "void WalletPanelHandler::OnPolkadotFeeEstimated("):
        code.append(extract(sources[PANEL], marker))
    # A focused branch probe. It cannot claim an upstream service test.
    api = sources["components/brave_wallet/browser/polkadot/polkadot_api_impl.cc"]
    key, = [line for line in api.splitlines() if line.startswith("constexpr std::string_view kAssetId = ")]
    marker = "  if (const auto* asset_id = payload->Find(kAssetId);"
    if api.count(marker) != 1:
        raise ValueError("Missing asset field gate")
    start = api.index(marker)
    gate = api[start:api.index("\n  }", start)+4]
    code.extend([key, "void CheckAsset(Payload* payload, Rejection callback) {", gate, "}"])
    code.append('#include "checks.h"')
    return "\n".join(code), {METHOD: TEST, **{"PanelProbe." + n: "checks.h" for n in PROBES}}


def parse_results(xml, expected, exit_code):
    root = ET.parse(xml).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(expected):
        raise ValueError("Unexpected panel test inventory")
    results = []
    seen = set()
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        path = case.get("file", "")
        if name != METHOD and path == str(HERE / "checks.h"):
            path = "checks.h"
        if name in seen or name not in expected or path != expected[name]:
            raise ValueError("Unexpected panel test result")
        seen.add(name)
        passed = case.get("status") == "run" and case.get("result") == "completed" and not len(case)
        results.append({"path": expected[name], "name": name, "status": "passed" if passed else "failed"})
    if seen != set(expected):
        raise ValueError("Missing panel test")
    clean = exit_code == 0 and all(root.get(k) == "0" for k in ("errors", "failures", "disabled"))
    clean = clean and all(case["status"] == "passed" for case in results)
    return {"status": "passed" if clean else "failed",
            "results": [r for r in results if r["name"] == METHOD],
            "probes": [r["name"] for r in results if r["name"] != METHOD and r["status"] == "passed"],
            "limitations": LIMITATIONS}


def run(root):
    code, expected = assemble(load_sources(root))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "cases.cc", "-o", "cases",
                        "-lgmock", "-lgtest_main", "-lgtest", "-pthread"],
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
        (output / "panel-results.json").write_text(json.dumps(result, indent=2) + "\n")
    if result["status"] != "passed":
        sys.exit(1)
