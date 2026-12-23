"""Run release C++ and GoogleTest bodies with inert local DOM fixtures."""
import hashlib
import json
import os
import socket
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
PINS = json.loads((ROOT / "pins.json").read_text())
PREFIX = "components/brave_ads/content/renderer/"
DATA = "test/data/brave_ads/conversions/order/"
PARAMETER = "BraveAdsOrderExtractorValueSelectorTest.ExtractsExpectedValue"
LIMITS = ("Unchanged upstream GoogleTest bodies with release C++ extraction logic, a jsdom document, "
          "synchronous callbacks and local data types. No Blink, Mojo, navigation or live orders.")


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def stage(source, work):
    code = {}
    fixtures = work / "fixtures"
    fixtures.mkdir()
    for key, digest in PINS.items():
        path = source / key
        require(path.resolve() == path and path.stat().st_size <= 1000000, "Invalid renderer source")
        data = path.read_bytes()
        require(hashlib.sha256(data).hexdigest() == digest, "Review changed renderer input " + key)
        if key.startswith(DATA):
            destination = fixtures / key.removeprefix(DATA)
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)
        elif key.startswith(PREFIX):
            code[key.removeprefix(PREFIX)] = data.decode().splitlines(keepends=True)

    def part(file, start=1, end=None):
        return f'#line {start} "{file}"\n' + "".join(
            line if not line.startswith('#include ') else '\n' for line in code[file][start-1:end])

    unit = '#include "dom.h"\n'
    for file in ("order_selector_match_info.h", "order_value_match_info.h", "order_value_extractor_util_constants.h",
                 "order_extractor_selector_util.cc", "order_id_extractor_util.cc", "order_value_extractor_util.cc",
                 "test/order_value_extraction_patterns_test_constants.h",
                 "test/order_id_extraction_patterns_test_constants.h", "test/html_test_util.cc"):
        unit += part(file)
    unit += 'namespace brave_ads {\n' + part('order_extractor.cc', 38, 79) + '}\n'
    # Never simulate a Mojo connection for the disconnect-on-navigation case.
    # Preserve the exact original test bodies, helper functions and parameters.
    groups = [
        ("order_extractor_renderer_test.cc", "RenderViewTest", 27, 44, 86, 1267, 52),
        ("order_extractor_value_selector_renderer_test.cc", "ValueSelectorTest", 27, 53, 86, -1, 6),
        ("order_extractor_site_fixtures_renderer_test.cc", "SiteFixturesRenderViewTest", 55, 65, 99, -1, 15),
    ]
    expected = {}
    for i, (name, suffix, start, stop, first, last, count) in enumerate(groups):
        unit += f"namespace brave_ads::suite{i} {{\n"
        if i == 1:
            unit += 'namespace {\n'  # closed by the upstream helpers
        unit += part(name, start, stop)
        unit += 'class BraveAdsOrderExtractor' + suffix + ' : public DomFixture'
        if i == 1:
            unit += ', public ::testing::WithParamInterface<ValueSelectorTestCase>'
        unit += ' {};\n'
        if i == 2:
            unit += '''std::string ReadHtmlFile(const std::string& key) {
              CHECK(key.find("..") == std::string::npos);
              std::ifstream file("fixtures/" + key);
              CHECK(file.good());
              return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
            }\n'''
        tests = part(name, first, last)
        unit += tests + '\n}\n'
        cases = re.findall(r'^TEST_([FP])\(\s*(\w+),\s*(\w+)\s*\)', tests, re.M)
        require(len(cases) == count, "Incomplete renderer inventory")
        for kind, suite, case in cases:
            test = suite + "." + case
            variants = re.findall(r'\.test_name = "(\w+)"', tests) if kind == "P" else []
            if kind == "P":
                require(test == PARAMETER and len(variants) == 38, "Unexpected parameter inventory")
            for variant in variants or [None]:
                key = test + ("/" + variant if variant else "")
                require(key not in expected, "Duplicate renderer name")
                expected[key] = (PREFIX + name, test)
    (work / "cases.cc").write_text(unit)
    return expected


def collect(expected, report, exit_code):
    require(exit_code == 0 and report["tests"] == len(expected) and report["failures"] == 0,
            "Incomplete or failed renderer run")
    seen, groups = set(), {}
    for suite in report["testsuites"]:
        for item in suite["testsuite"]:
            key = suite["name"] + "." + item["name"]
            require(key in expected and key not in seen and item["status"] == "RUN"
                    and item["result"] == "COMPLETED" and not item.get("failures"), "Unexpected renderer test " + key)
            seen.add(key)
            groups.setdefault(expected[key], []).append(key)
    require(set(expected) == seen, "Missing renderer result")
    return dict(status="passed", limitations=LIMITS, invocations=len(seen), results=[
        dict(path=path, name=name, status="passed", invocations=keys)
        for (path, name), keys in groups.items()
    ])


def main(source, output):
    require(sys.platform == "linux" and os.geteuid() != 0
            and all(name == "lo" for _, name in socket.if_nameindex()), "Use isolated Linux runner")
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        expected = stage(source, work)
        subprocess.run(["g++-13", "-std=c++23", "-O0", "-I", str(ROOT), "-I", str(ROOT.parent / "native-ads"),
                        "cases.cc", "-lgmock", "-lgtest_main", "-lgtest", "-lre2", "-o", "renderer"],
                       cwd=work, timeout=120, check=True)
        proc = subprocess.run(["/node", str(ROOT / "dom.mjs")], cwd=work, timeout=100)
        result = collect(expected, json.loads((work / "cases.json").read_text()), proc.returncode)
        (output / "renderer-results.json").write_text(json.dumps(result))
        print("Order extractor tests", len(result["results"]), "across", result["invocations"], "invocations")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
