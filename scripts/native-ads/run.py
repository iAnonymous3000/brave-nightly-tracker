"""Compile and run pinned Brave Ads component tests in the offline Linux worker."""

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
PINS = json.loads((ROOT / "pins.json").read_text())
PREFIX = "components/brave_ads/"
RECAP_HOST = "components/brave_recap/common/webui_constants.h"
CORE = PREFIX + "core/internal/"
URL = CORE + "common/url/"
ORDER = CORE + "creatives/conversions/order/"
RESOURCE = ORDER + "resource/"
CONVERSIONS = CORE + "user_engagement/conversions/"
RENDERER = PREFIX + "content/renderer/"
FIXED = CORE + "account/user_data/fixed/"
LANGUAGE = "browser/brave_ads/tabs/language_detection"
SEARCH = PREFIX + "content/browser/creatives/search_result_ad/"
EXTRACTOR = SEARCH + "creative_search_result_ad_mojom_web_page_entities_extractor"
TESTS = {
    RENDERER + "order_id_extractor_util_unittest.cc": 6,
    RENDERER + "order_value_extractor_util_unittest.cc": 25,
    RENDERER + "order_extractor_selector_util_unittest.cc": 7,
    ORDER + "order_extraction_patterns_json_reader_unittest.cc": 27,
    ORDER + "order_extraction_patterns_json_reader_util_unittest.cc": 19,
    RESOURCE + "order_extraction_patterns_resource_unittest.cc": 12,
    ORDER + "order_extraction_patterns_matcher_util_unittest.cc": 12,
    CORE + "tabs/tab_util_unittest.cc": 12,
    FIXED + "conversion_user_data_util_unittest.cc": 4,
    URL + "url_util_internal_unittest.cc": 4,
    URL + "url_util_unittest.cc": 3,
    ORDER + "order_extraction_patterns_util_unittest.cc": 23,
    ORDER + "order_extraction_patterns_matcher_unittest.cc": 13,
    FIXED + "conversion_user_data_unittest.cc": 2,
    LANGUAGE + "_unittest.cc": 5,
    CORE + "tabs/tab_manager_unittest.cc": 39,
    EXTRACTOR + "_unittest.cc": 27,
}

# Only the Recap cases exercise the simple chrome:// URL subset supported
# here. Preserve the original namespace, method bodies and source locations.
SELECTED_TESTS = {
    URL + "url_util_internal_unittest.cc": (125, 164, "brave_ads::internal"),
    URL + "url_util_unittest.cc": (189, 215, "brave_ads"),
}

# Exact inclusive lines of complete functions in reviewed files. Everything
# else in these translation units depends on Blink or unrelated services.
SLICES = {
    RENDERER + "order_id_extractor_util.cc": [(151, 165)],
    RENDERER + "order_value_extractor_util.cc": [(161, 188), (235, 250)],
    RENDERER + "order_extractor_selector_util.cc": [(103, 137)],
    URL + "url_util.cc": [(29, 34), (36, 60), (62, 71), (87, 90)],
    CORE + "creatives/conversions/test/campaign_conversion_test_util.cc": [(14, 27)],
    CONVERSIONS + "conversions_util.cc": [(19, 58)],
}

LIMITS = (
    "Isolated C++ component tests against pinned Brave functions and RE2. "
    "Chromium containers, URL handling, JSON, Mojo records, language state, "
    "Ads settings, notifications, preferences, Recap feature state and time use "
    "local adapters. No browser, Blink, IPC, feature defaults, live ads or network."
)


def require(condition, why):
    if not condition:
        raise ValueError(why)


def select_tests(name, text):
    if name == EXTRACTOR + "_unittest.cc":
        # The escaping-only assertion would check a Chromium adapter. Leave
        # this complete method out, retaining the upstream fixture helpers.
        lines = text.splitlines(keepends=True)
        require(len(lines) > 260 and lines[243].startswith("TEST(") and lines[259] == "}\n"
                and "ExtractWhenDataPlacementIdIncludeUnreservedCharacters" in lines[244],
                "Unexpected escaping case boundary")
        return "".join(lines[:243] + ["\n"] * 17 + lines[260:])
    if name not in SELECTED_TESTS:
        return text
    first, last, namespace = SELECTED_TESTS[name]
    lines = text.splitlines(keepends=True)[first - 1:last]
    require(len(lines) == last - first + 1 and lines[0].startswith("TEST(")
            and lines[-1] == "}\n", "Unexpected case boundary")
    return f'namespace {namespace} {{\n#line {first} "{name}"\n' + "".join(lines) + "}\n"


def stage(source, work):
    files = {}
    names = {}
    for name, expected in PINS.items():
        allowed = name.startswith(PREFIX) or name == RECAP_HOST or name in {
            LANGUAGE + suffix for suffix in (".h", ".cc", "_unittest.cc")}
        require(allowed and all(re.fullmatch(r"[a-z0-9_][a-z0-9_.-]*", p)
                for p in name.split("/")), "Unexpected source path")
        path = source / name
        require(path.resolve() == path and path.stat().st_size <= 1000000, "Unexpected release file")
        data = path.read_bytes()
        require(hashlib.sha256(data).hexdigest() == expected, "Changed release file " + name)
        files[name] = data.decode("utf8")
    require({p for p in files if p.endswith("_unittest.cc")} == set(TESTS), "Unexpected test files")
    for name, count in TESTS.items():
        files[name] = select_tests(name, files[name])
        tests = re.findall(r"^TEST(?:_F)?\(\s*(\w+)\s*,\s*(\w+)\s*\)", files[name], re.M)
        require(len(tests) == count, "Changed test inventory")
        for suite, case in tests:
            full = suite + "." + case
            require(full not in names and "DISABLED_" not in full, "Invalid test name")
            names[full] = name

    # Compile from a fresh copy of the exact bytes just checked, never
    # allowing an unpinned file in the downloaded tree onto the include path.
    for name, text in files.items():
        target = work / "brave" / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(text.encode("utf8"))
    for name, text in files.items():
        if name in SLICES or name.endswith(".json"):
            continue
        # Browser dependencies are supplied centrally by base.h and
        # fixtures.h. Only the include names in these pinned files exist.
        for header in re.findall(r'^#include "([a-zA-Z0-9_/.-]+)"', text, re.M):
            target = work / header
            require(target.resolve().is_relative_to(work), "Unexpected include")
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("#pragma once\n")

    def include(name):
        require(name in files, "Missing reviewed source")
        return '#include "brave/' + name + '"\n'

    # Most files build together to keep the runner small. JSON utility and
    # reader have separate anonymous namespaces with duplicate constants.
    helper = ORDER + "order_extraction_patterns_json_reader_util.cc"
    (work / "reader_util.cc").write_text('#include "base.h"\n' + include(helper))
    unit = '#include "fixtures.h"\n'
    unit += '#include "language.h"\n'
    unit += '#include "ads_search.h"\n'
    unit += include(RENDERER + "order_value_extractor_util_constants.h")
    unit += include(FIXED + "conversion_user_data_constants.h")
    unit += include(CONVERSIONS + "actions/conversion_action_types.h")
    unit += include(CORE + "creatives/conversions/campaign_conversion_info.h")
    unit += include(CONVERSIONS + "conversions_util_internal.cc")
    unit += include(URL + "url_util_internal.cc")
    for name, ranges in SLICES.items():
        namespace = "brave_ads::test" if "/test/" in name else "brave_ads"
        unit += "namespace " + namespace + " {\n"
        for first, last in ranges:
            lines = files[name].splitlines(keepends=True)[first - 1:last]
            require(len(lines) == last - first + 1 and lines[-1] == "}\n", "Unexpected function boundary")
            unit += f'#line {first} "{name}"\n' + "".join(lines)
        unit += "}\n"
    for name in [
        CORE + "creatives/conversions/campaign_conversion_info.cc",
        CORE + "tabs/tab_info.cc", CORE + "tabs/tab_util.cc",
        CORE + "tabs/tab_manager.cc",
        CORE + "tabs/test/tab_manager_observer_mock.cc",
        CONVERSIONS + "actions/conversion_action_types_util.cc",
        CONVERSIONS + "conversion/conversion_info.cc",
        CONVERSIONS + "conversion/conversion_builder.cc",
        FIXED + "conversion_user_data_util.cc",
        FIXED + "conversion_user_data.cc",
        LANGUAGE + ".cc",
        SEARCH + "test/creative_search_result_ad_mojom_test_util.cc",
        SEARCH + "test/creative_search_result_ad_mojom_web_page_entities_test_util.cc",
        EXTRACTOR + ".cc",
        ORDER + "test/order_extraction_patterns_ad_event_test_util.cc",
        ORDER + "order_extraction_patterns_matcher_util.cc",
        ORDER + "order_extraction_patterns_matcher.cc",
        ORDER + "order_extraction_patterns_util.cc",
        RESOURCE + "component_order_id_extraction_patterns_info.cc",
        RESOURCE + "component_order_value_extraction_patterns_info.cc",
        RESOURCE + "order_extraction_patterns_info.cc",
        RESOURCE + "order_extraction_patterns_resource_info.cc",
        RESOURCE + "order_extraction_selector_info.cc",
        ORDER + "order_extraction_patterns_json_reader.cc",
        RESOURCE + "order_extraction_patterns_resource.cc",
        RESOURCE + "test/order_extraction_patterns_resource_test_util.cc",
        *TESTS,
    ]:
        unit += include(name)
    (work / "ads.cc").write_text(unit)
    return names


def read_results(report, expected):
    rows = {}
    require(report["tests"] == len(expected), "Incomplete GoogleTest inventory")
    for suite in report["testsuites"]:
        for item in suite["testsuite"]:
            name = suite["name"] + "." + item["name"]
            require(name in expected and name not in rows and item["status"] == "RUN", "Unexpected test")
            require(item["result"] in ("COMPLETED", "SKIPPED"), "Missing outcome")
            status = "failed" if item.get("failures") else "skipped" if item["result"] == "SKIPPED" else "passed"
            rows[name] = {"name": name, "path": expected[name], "status": status}
    require(rows.keys() == expected.keys(), "Missing test results")
    require(report["failures"] == sum(row["status"] == "failed" for row in rows.values()), "Failure count mismatch")
    return list(rows.values())


def execute(source, work):
    names = stage(source, work)
    env = {"PATH": "/usr/bin:/bin", "TMPDIR": str(work), "LANG": "C"}
    subprocess.run([
        "/usr/bin/g++-13", "-std=c++23", "-O0", "-g0", "-pthread", "-I.", "-I" + str(ROOT),
        "ads.cc", "reader_util.cc", "-lgmock", "-lgtest_main", "-lgtest", "-lre2", "-lpsl", "-o", "ads",
    ], env=env, cwd=work, timeout=150, check=True)
    run = subprocess.run(["./ads", "--gtest_output=json:report.json", "--gtest_brief=1"],
                         env=env, cwd=work, timeout=30)
    results = read_results(json.loads((work / "report.json").read_text()), names)
    require(run.returncode == int(any(row["status"] == "failed" for row in results)), "Unexpected exit code")
    return results


def main(source, output):
    receipt = {"status": "failed", "results": [], "limitations": LIMITS}
    try:
        require(sys.platform == "linux" and os.geteuid() != 0, "Use the unprivileged isolated Linux worker")
        with tempfile.TemporaryDirectory(prefix="ads-", dir="/tmp") as directory:
            receipt["results"] = execute(source.resolve(), Path(directory))
        if receipt["results"] and all(row["status"] == "passed" for row in receipt["results"]):
            receipt["status"] = "passed"
    finally:
        with (output / "ads-results.json").open("x") as out:
            json.dump(receipt, out)
    return 0 if receipt["status"] == "passed" else 1


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]), Path(sys.argv[2])))
