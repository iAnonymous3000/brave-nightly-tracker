"""Release-pinned iOS Recap factory GoogleTests, compiled as isolated C++."""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = "ios/browser/ui/webui/brave_web_ui_controller_factory"
TEST = BASE + "_unittest.mm"
CHROME = "chromium/ios/chrome/browser/webui/ui_bundled/chrome_web_ui_ios_controller_factory.mm"
RECAP = "components/brave_recap/common/"
LIMITATIONS = (
    "Unmodified GoogleTests and Brave Recap routing with synthetic feature switches, "
    "profiles, controller objects and an empty Chromium fallback registry. No iOS "
    "application, WebKit, page rendering, URL rewriting or default rollout check."
)


def load_sources(root):
    sources = {}
    for path, digest in json.loads((HERE / "pins.json").read_text()).items():
        raw = (root / path).read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError(f"Unreviewed bytes in {path}")
        sources[path] = raw.decode("utf-8")
    return sources


def section(text, start, stop=None):
    begin = text.index(start)
    return text[begin:text.index(stop, begin) if stop else len(text)]


def assemble(sources):
    # Both .mm files use ordinary C++ after the native imports. Keep all
    # Brave factory functions and the original fixture including its fakes.
    fixture = section(sources[TEST], "namespace {")
    line = sources[TEST][:sources[TEST].index(fixture)].count("\n") + 1
    cases = re.findall(r"^TEST_F\((\w+),\s*(\w+)\)", fixture, re.M)
    expected = {f"{suite}.{name}": TEST for suite, name in cases}
    if len(cases) != 3 or len(expected) != 3:
        raise ValueError("Unexpected Recap test inventory")
    return "\n".join([
        '#include "adapters.h"',
        sources[RECAP + "webui_constants.h"],
        section(sources[RECAP + "features.cc"], "namespace brave_recap::features {"),
        section(sources[BASE + ".h"], "class BraveWebUIControllerFactory :", "#endif"),
        section(sources[BASE + ".mm"], "using web::WebUIIOS;"),
        "namespace {",
        "using WebUIIOSFactoryFunction = brave::WebUIIOSFactoryFunction;",
        "WebUIIOSFactoryFunction GetWebUIIOSFactoryFunction(const GURL&) { return nullptr; }",
        "}",
        section(sources[CHROME], "NSInteger ChromeWebUIIOSControllerFactory::GetErrorCodeForWebUIURL(",
                "// static"),
        f'#line {line} "{TEST}"', fixture,
    ]), expected


def parse_results(path, expected, exit_code):
    root = ET.parse(path).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(expected):
        raise ValueError("GoogleTest case count mismatch")
    seen = set()
    results = []
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        if name not in expected or name in seen or case.get("file") != expected[name]:
            raise ValueError(f"Unexpected GoogleTest identity {name}")
        seen.add(name)
        if case.find("failure") is not None or case.find("error") is not None:
            status = "failed"
        elif case.get("status") != "run" or case.get("result") != "completed" or len(case):
            status = "skipped"
        else:
            status = "passed"
        results.append({"path": expected[name], "name": name, "status": status})
    if seen != set(expected):
        raise ValueError("Incomplete GoogleTest inventory")
    passed = (exit_code == 0 and all(root.get(k) == "0" for k in ("failures", "errors", "disabled"))
              and all(row["status"] == "passed" for row in results))
    return {"status": "passed" if passed else "failed", "results": results,
            "limitations": LIMITATIONS}


def run(source):
    code, expected = assemble(load_sources(source))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(
            ["/usr/bin/g++-13", "-std=c++20", "-I", str(HERE), "cases.cc",
             "-o", "cases", "-lgtest_main", "-lgtest", "-pthread"],
            cwd=work, env=env, timeout=120, check=True,
        )
        proc = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                              cwd=work, env=env, timeout=30)
        return parse_results(work / "cases.xml", expected, proc.returncode)


if __name__ == "__main__":
    source_root, output_root = map(Path, sys.argv[1:])
    report = output_root / "recap-results.json"
    result = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        result = run(source_root)
    finally:
        report.write_text(json.dumps(result, indent=2) + "\n")
    sys.exit(0 if result["status"] == "passed" else 1)
