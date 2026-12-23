"""Run the original sponsored-content subscription tests against reviewed Ads methods."""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
SERVICE = "components/brave_ads/browser/ads_service_impl.cc"
TEST = "components/brave_ads/browser/ads_service_impl_unittest.cc"
SUITE = "BraveAdsAdsServiceImplTest"
CASES = (
    "DoesNotRegisterSponsoredContentComponentWhenNeitherAdUnitIsEnabled",
    "RegistersSponsoredContentComponentWhenSponsoredAdsBecomeEnabledWhileRunning",
    "UnregistersSponsoredContentComponentWhenBothAdUnitsBecomeDisabledWhileRunning",
)
METHODS = (
    "Init", "InitializePrefChangeRegistrar", "InitializeBraveRewardsPrefChangeRegistrar",
    "InitializeNotificationAdsPrefChangeRegistrar", "InitializeSponsoredAdsPrefChangeRegistrar",
    "UserHasJoinedBraveRewards", "IsSponsoredAdsEnabled", "IsNotificationAdsEnabled",
    "CanStartBatAdsService", "MaybeStartBatAdsService", "GetDeviceIdAndMaybeStartBatAdsServiceCallback",
    "InitializeBatAdsCallback", "ShouldClearAdsData", "OnAdsPrefChanged",
    "RegisterOrUnregisterSponsoredContentServiceObservation",
)
LIMITATIONS = (
    "Original Ads observer tests and release subscription logic with in-memory preferences, "
    "synthetic service startup and observer call counters. No browser, real profile, IPC, "
    "component download or notification delivery."
)


def load_sources(root):
    pins = json.loads((HERE / "pins.json").read_text())
    if set(pins) != {SERVICE, TEST}:
        raise ValueError("Unexpected Ads inputs")
    sources = {}
    for path, expected in pins.items():
        data = (root / path).read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"Unreviewed Ads source in {path}")
        sources[path] = data.decode("utf-8")
    return sources


def definition(source, pattern, path):
    """The reviewed definitions have unindented closing braces."""
    match, = re.finditer(pattern, source, re.M)
    start = match.start()
    end = source.index("\n}", match.end()) + 2
    line = source.count("\n", 0, start) + 1
    return f'#line {line} "{path}"\n' + source[start:end]


def assemble(sources):
    parts = ['#include "adapters.h"', "namespace brave_ads {"]
    for method in METHODS:
        parts.append(definition(sources[SERVICE], rf"^(?:bool|void) AdsServiceImpl::{method}\(", SERVICE))
    for case in CASES:
        parts.append(definition(sources[TEST], rf"^TEST_F\(\s*{SUITE},\s*{case}\) \{{", TEST))
    parts.append("}")
    return "\n".join(parts)


def parse_results(xml, exit_code):
    root = ET.parse(xml).getroot()
    if root.tag != "testsuites" or root.get("tests") != str(len(CASES)):
        raise ValueError("Unexpected Ads inventory")
    expected = {f"{SUITE}.{name}" for name in CASES}
    rows = []
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        if name not in expected or case.get("file") != TEST:
            raise ValueError("Unexpected Ads result")
        expected.remove(name)
        passed = case.get("status") == "run" and case.get("result") == "completed" and not len(case)
        rows.append({"path": TEST, "name": name, "status": "passed" if passed else "failed"})
    if expected:
        raise ValueError("Missing Ads test")
    clean = (exit_code == 0 and all(root.get(k) == "0" for k in ("errors", "failures", "disabled"))
             and all(row["status"] == "passed" for row in rows))
    return {"status": "passed" if clean else "failed", "results": rows, "limitations": LIMITATIONS}


def run(root):
    code = assemble(load_sources(root))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "cases.cc", "-o", "cases",
                        "-lgtest_main", "-lgtest", "-pthread"],
                       cwd=work, env=env, timeout=120, check=True)
        process = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                                 cwd=work, env=env, timeout=30)
        return parse_results(work / "cases.xml", process.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    result = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        result = run(source)
    finally:
        (output / "policy-results.json").write_text(json.dumps(result, indent=2) + "\n")
    if result["status"] != "passed":
        sys.exit(1)
