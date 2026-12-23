"""Offline Linux GoogleTest runner for reviewed Brave Ads conversion callbacks."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent
ADS = ROOT.parent / "native-ads"
PINS = json.loads((ROOT / "pins.json").read_text())
CORE = "components/brave_ads/core/internal/"
CV = CORE + "user_engagement/conversions/"
CAMPAIGN = CORE + "creatives/conversions/"
ORDER = CAMPAIGN + "order/"
RESOURCE = ORDER + "resource/"
SOURCE = CV + "conversions_unittest.cc"
INTERNALS = CORE + "ads_internals/ads_internals_util"
PANEL = INTERNALS + "_unittest.cc"
PANEL_RANGES = [(160, 215), (217, 275), (404, 467)]
TEST_RANGES = [
    (107, 130), (720, 787), (858, 905), (1115, 1141), (1143, 1175), (1177, 1217),
    (1348, 1430), (1432, 1512), (1514, 1600), (1602, 1652), (1654, 1704),
    (1706, 1753), (1755, 1825), (1827, 1920), (1922, 1992), (2144, 2174),
    (2176, 2215), (2217, 2264), (2266, 2334), (2336, 2437),
]
LIMITS = (
    "Pinned Conversions, TabManager and upstream GoogleTest assertions. In-memory "
    "tables, deterministic FIFO callbacks, fixture profile, clock, URLs, events "
    "and Mojo records. No real database, account, renderer, concurrent threads or network."
)


def require(condition, why):
    if not condition:
        raise ValueError(why)


def select(text, path=SOURCE):
    lines = text.splitlines(keepends=True)
    cases, expected = [], {}
    suite = "BraveAdsConversionsTest" if path == SOURCE else "BraveAdsAdsInternalsUtilTest"
    for first, last in TEST_RANGES if path == SOURCE else PANEL_RANGES:
        body = "".join(lines[first - 1:last])
        match = re.fullmatch(r"TEST_F\(\s*(" + suite + r"),\s*(\w+)\) \{.*?\n\}\n", body, re.S)
        require(match and body.count("TEST_F(") == 1 and "\n}\n" not in body[:-1], "Unexpected case boundary")
        name = ".".join(match.groups())
        require(name not in expected and "DISABLED_" not in name, "Invalid case")
        expected[name] = path
        cases.append(f'#line {first} "{path}"\n' + body)
    return "".join(cases), expected


def stage(source, work):
    files = {}
    for name, pin in PINS.items():
        require(name.startswith("components/brave_ads/core/") and all(
            re.fullmatch(r"[a-z0-9_][a-z0-9_.-]*", p) for p in name.split("/")), "Invalid pin path")
        path = source / name
        require(path.resolve() == path and path.stat().st_size <= 1000000, "Unexpected file")
        data = path.read_bytes()
        require(hashlib.sha256(data).hexdigest() == pin, "Changed source " + name)
        files[name] = data.decode("utf8")
    cases, expected = select(files[SOURCE])
    panel_cases, panel_expected = select(files[PANEL], PANEL)
    expected.update(panel_expected)
    feature = CV + "conversions_feature.h"
    url = CORE + "common/url/url_util.cc"
    # Compile only the used URL helpers and feature defaults from these units.
    # All other staged .cc and .h files are unmodified.
    for name, text in files.items():
        if name in (feature, SOURCE, PANEL, url):
            continue
        target = work / "brave" / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text)
    for text in files.values():
        for header in re.findall(r'^#include "([a-zA-Z0-9_/.-]+)"', text, re.M):
            target = work / header
            require(target.resolve().is_relative_to(work), "Invalid include")
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("#pragma once\n")

    def include(name):
        require(name in files, "Missing production file " + name)
        return '#include "brave/' + name + '"\n'

    def lines(name, first, last):
        return f'#line {first} "{name}"\n' + "".join(files[name].splitlines(keepends=True)[first - 1:last])

    reader = ORDER + "order_extraction_patterns_json_reader_util.cc"
    (work / "reader.cc").write_text('#include "base.h"\n' + include(reader))
    unit = '#include "fixtures.h"\n#include "tasks.h"\n'
    unit += include(CAMPAIGN + "campaign_conversion_info.cc")
    unit += include(CV + "actions/conversion_action_types.h")
    unit += include(CV + "attempted_ad_event_key.h")
    unit += '#include "store.h"\nnamespace brave_ads {\n'
    unit += lines(url, 29, 34) + lines(url, 62, 90)
    unit += "inline std::optional<bool> kConversionsFeature;\n"
    unit += "namespace defaults {\n" + lines(feature, 20, 20) + lines(feature, 30, 37) + "}\n"
    unit += "using defaults::kCampaignConversionCap;\nusing defaults::kAdEventsTimeWindow;\n}\n"
    for name in [
        CORE + "tabs/tab_info.cc", CORE + "tabs/tab_util.cc", CORE + "tabs/tab_manager.cc",
        CV + "conversions_util_internal.cc", CV + "conversions_util.cc",
        CV + "actions/conversion_action_types_util.cc", CV + "conversion/conversion_info.cc",
        CV + "conversion/conversion_builder.cc",
        CV + "types/default_conversion/campaign_conversion_url_pattern/campaign_conversion_url_pattern_util.cc",
        CAMPAIGN + "campaign_conversion_util.cc", CAMPAIGN + "test/campaign_conversion_test_util.cc",
        ORDER + "order_extraction_patterns_matcher_util.cc", ORDER + "order_extraction_patterns_matcher.cc",
        ORDER + "order_extraction_patterns_util.cc",
        RESOURCE + "component_order_id_extraction_patterns_info.cc",
        RESOURCE + "component_order_value_extraction_patterns_info.cc",
        RESOURCE + "order_extraction_patterns_info.cc", RESOURCE + "order_extraction_patterns_resource_info.cc",
        RESOURCE + "order_extraction_selector_info.cc", ORDER + "order_extraction_patterns_json_reader.cc",
        RESOURCE + "order_extraction_patterns_resource.cc", CV + "pending_conversion_info.cc",
        CV + "conversions.cc", CV + "test/conversions_observer_mock.cc",
        CV + "test/conversions_test_constants.h", CV + "test/conversions_test_util.cc",
    ]:
        unit += include(name)
    unit += '#include "handler.h"\n' + include(CV + "conversions_test_base.cc")
    unit += "namespace brave_ads {\n" + lines(SOURCE, 46, 46) + cases + "}\n"
    unit += '#include "diagnostics.h"\n' + include(INTERNALS + ".cc")
    unit += "namespace brave_ads {\n" + lines(PANEL, 49, 70) + panel_cases + "}\n"
    (work / "cases.cc").write_text(unit)
    return expected


def parse_results(xml, expected, exit_code):
    root = ET.parse(xml).getroot()
    require(root.tag == "testsuites" and int(root.attrib["tests"]) == len(expected), "Unexpected case count")
    rows = {}
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        require(name in expected and name not in rows and case.get("file") == expected[name], "Unexpected case")
        passed = case.get("status") == "run" and case.get("result") == "completed" and not len(case)
        rows[name] = dict(name=name, path=expected[name], status="passed" if passed else "failed")
    require(rows.keys() == expected.keys(), "Missing test results")
    clean = exit_code == 0 and all(root.get(k) == "0" for k in ("errors", "failures", "disabled"))
    clean = clean and all(row["status"] == "passed" for row in rows.values())
    return dict(status="passed" if clean else "failed", results=list(rows.values()), limitations=LIMITS)


def run(source):
    require(sys.platform == "linux" and os.geteuid() != 0, "Use the unprivileged isolated Linux worker")
    with tempfile.TemporaryDirectory(prefix="conversions-", dir="/tmp") as folder:
        work = Path(folder)
        expected = stage(source.resolve(), work)
        env = {"PATH": "/usr/bin:/bin", "TMPDIR": folder, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-DTRACKER_CONVERSIONS", "-I.",
                        "-I" + str(ROOT), "-I" + str(ADS), "cases.cc", "reader.cc", "-pthread",
                        "-lgmock", "-lgtest_main", "-lgtest", "-lre2", "-lpsl", "-o", "cases"],
                       cwd=work, env=env, timeout=160, check=True)
        proc = subprocess.run(["./cases", "--gtest_output=xml:cases.xml", "--gtest_brief=1"],
                              cwd=work, env=env, timeout=30)
        return parse_results(work / "cases.xml", expected, proc.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    result = dict(status="failed", results=[], limitations=LIMITS)
    try:
        result = run(source)
    finally:
        with (output / "conversions-results.json").open("x") as receipt:
            json.dump(result, receipt)
    sys.exit(0 if result["status"] == "passed" else 1)
